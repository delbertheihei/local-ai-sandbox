# Docker Compose 线上部署指南

部署方式：Linux 单机 + App 单实例 + Nginx + Certbot（Let's Encrypt 免费证书）。网页和 API 共用一个域名，数据库与证书放在宿主机目录。

以下服务器命令使用 **Ubuntu 24.04、Bash、具有 sudo 权限的用户**。统一将仓库放在 `/opt/sp-api-sandbox`。域名、邮箱、仓库地址、IP 和版本号均需替换为实际值。首次部署需要真实域名及签发邮箱，不能使用示例值申请证书。

## 1. 前提与边界

- 建议先配置 2 核 CPU、4 GB 内存；这是起步建议，需按真实数据量监测调整。
- 域名 A 记录指向服务器公网 IP；如有 AAAA 记录，必须同样能访问本机，否则删除错误记录。
- 云安全组允许公网 TCP 80/443；SSH 仅允许管理员出口 IP。HTTP-01 验证必须允许公网访问 80 端口验证路径。
- `9001` 不映射到宿主机，业务访问通过 Nginx。HTTPS 按来源 IP 放行团队、后端和实际授权流程调用方。
- 当前 App 没有统一用户鉴权；IP 放行只是团队联调环境的访问边界，不是多租户隔离。如果调用方无固定出口 IP，需要先补鉴权或配置 VPN。
- LokiJS 是进程内数据库，文件持久化；不要扩容 App 副本，不要让多个进程共享数据库文件。
- 发布和备份允许短暂中断。不提供单机故障下的高可用。
- 本方案不修改业务代码。当前 `/health` 仅表示 HTTP 服务存活，不保证数据库异步加载完毕或上游服务可用；实际验收需读取数据。
- 当前数据库每 4 秒自动保存，但尚无完整 SIGTERM 退出保存流程。发布前必须暂停写入并确认落盘；异常终止仍可能丢失最近修改。

## 2. 安装 Docker Engine 与 Compose 插件

已有 Docker 和 Compose v2 的服务器可跳过安装，直接检查版本。

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

退出 SSH 后重新登录，使组权限生效。Docker 组拥有接近 root 的权限，只授予管理员。

```bash
docker version
docker compose version
```

## 3. 获取项目并准备配置

先设置实际仓库 URL（当前仓库的 Git 远端可能需要内部访问权限）：

```bash
read -r -p 'Git repository URL: ' REPO_URL
sudo install -d -o "$USER" -g "$(id -gn)" /opt/sp-api-sandbox
git clone "$REPO_URL" /opt/sp-api-sandbox
cd /opt/sp-api-sandbox/deployment/docker

cp .env.example .env
cp app.env.example app.env
cp nginx/access.conf.example nginx/access.conf
mkdir -p nginx/templates state/data state/logs state/letsencrypt state/acme backups
chmod 600 .env app.env
sudo chown -R 1000:1000 state/data state/logs
sudo chmod 700 state/data state/logs

nano .env
nano app.env
nano nginx/access.conf
```

如果没有 nano，可使用 vi 或其他文本编辑器。

`.env` 示例：

```dotenv
APP_DOMAIN=sandbox.your-company.com
APP_IMAGE=local-ai-sandbox:release-001
```

`app.env` 中必须把 `LWA_MOCK_APPSTORE_CALLBACK_BASE_URL` 设置成同一域名的 HTTPS URL；根据需要填写模型、LWA、SQS 测试凭证。业务回调 `LWA_MOCK_REDIRECT_URI` 是消费方应用地址，不要机械替换成沙箱域名。密钥仅存于服务器，不提交 Git，也不复制本地 `.env` 到镜像。Compose 在容器内强制开启文件持久化和请求日志脱敏。

来源限制示例（替换文档示例 IP）：

```nginx
allow 203.0.113.10;     # 团队公网出口
allow 198.51.100.20;    # 调用后端公网出口
deny all;
```

`nginx/access.conf` 默认全部拒绝外部来源。未放行时 HTTPS 返回 403 是预期行为。需要同时考虑浏览器、后端和授权流程的实际调用来源；若前面还有负载均衡或 CDN，必须另行配置可信 real_ip 来源，本方案默认 Nginx 直接接收请求。

运行目录：

```text
deployment/docker/
├── compose.yaml
├── .env                         # Compose 参数，不提交
├── app.env                      # App 配置与密钥，不提交
├── renew-certificates.sh
├── nginx/
│   ├── bootstrap.conf.template   # 首次签发用 HTTP 配置
│   ├── https.conf.template       # 正常 HTTPS 配置
│   ├── access.conf              # 实际来源限制，不提交
│   └── templates/               # 当前生效模板，不提交
├── state/
│   ├── data/sandbox.db
│   ├── logs/requests.jsonl
│   ├── letsencrypt/             # 完整证书目录，包含私钥
│   └── acme/                    # HTTP 验证文件
└── backups/
```

## 4. 构建并启动 App

以下 Compose 命令均在 `/opt/sp-api-sandbox/deployment/docker` 执行。Dockerfile 使用仓库根目录作为构建上下文，执行 `npm ci`、TypeScript 编译并保留生产依赖、`public` 和 `res`。运行用户是 UID/GID 1000，启动不依赖根目录 `.env`。

```bash
cd /opt/sp-api-sandbox/deployment/docker
docker compose config --quiet
docker compose build --pull app
docker compose up -d app
docker compose ps
docker compose logs --tail=100 app
docker compose exec -T app node -e "fetch('http://127.0.0.1:9001/health').then(async r=>{console.log(await r.text());process.exit(r.ok?0:1)}).catch(e=>{console.error(e);process.exit(1)})"
```

若需要迁移本地数据：先在源环境暂停写入、等待保存并停止源服务，确认数据库文件完整，再在服务器停止 App、复制文件并设置权限，最后启动。不要复制正在写入的文件。

```bash
# 在源电脑执行：替换文件路径、服务器用户和服务器地址
scp /path/to/sandbox.db deploy@your-server:/tmp/sandbox.db

# 回到服务器执行
cd /opt/sp-api-sandbox/deployment/docker
docker compose stop app
sudo install -o 1000 -g 1000 -m 600 /tmp/sandbox.db state/data/sandbox.db
rm /tmp/sandbox.db
docker compose up -d app
```

## 5. 首次签发免费证书

**不能在证书不存在时先启用 HTTPS 配置。** 先复制只监听 HTTP 的引导模板，Nginx 此时不代理业务请求，也不依赖 App 启动。

```bash
cd /opt/sp-api-sandbox/deployment/docker
cp nginx/bootstrap.conf.template nginx/templates/default.conf.template
docker compose up -d nginx
docker compose exec -T nginx nginx -t

# 从本节开始，同一 Bash 会话中保留 DOMAIN 和 CERT_EMAIL；重连后需重新设置。
read -r -p 'Actual domain, without https://: ' DOMAIN
read -r -p 'Certificate notification email: ' CERT_EMAIL

# 检查外部域名是否能访问验证路径；最好再从其他公网机器执行 curl。
mkdir -p state/acme/.well-known/acme-challenge
printf 'acme-ok\n' > state/acme/.well-known/acme-challenge/probe
curl --fail "http://$DOMAIN/.well-known/acme-challenge/probe"
rm state/acme/.well-known/acme-challenge/probe

docker compose run --rm certbot certonly \
  --webroot --webroot-path /var/www/certbot \
  --cert-name "$DOMAIN" --domain "$DOMAIN" \
  --email "$CERT_EMAIL" --agree-tos --non-interactive
```

`DOMAIN` 必须与 `.env` 的 `APP_DOMAIN` 完全一致。若失败，先检查 DNS、AAAA、云安全组和 80 端口占用，避免反复申请触发签发限制。

签发成功后切换模板：

```bash
cp nginx/https.conf.template nginx/templates/default.conf.template
docker compose up -d --force-recreate nginx
docker compose exec -T nginx nginx -t
curl --fail "https://$DOMAIN/health"
```

模板由官方 Nginx 容器启动脚本替换 `APP_DOMAIN`；不会替换 Nginx 自身的 `$host`、`$uri` 等变量。证书挂载整个 `/etc/letsencrypt`，保留 `live` 到 `archive` 的链接。

## 6. 自动续期

先进行续期演练：

```bash
cd /opt/sp-api-sandbox/deployment/docker
docker compose run --rm certbot renew --dry-run
sh ./renew-certificates.sh
```

脚本通过宿主机启动一次性 Certbot 容器；续期命令成功后检查并平滑重载 Nginx。未到续期时间时，Certbot 不重新签发；脚本仍会重载 Nginx。任一步失败会以非零退出。

安装 root 定时任务，每天检查两次，使用 flock 防止重叠：

```bash
sudo tee /etc/cron.d/sp-api-sandbox-certbot >/dev/null <<'EOF'
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
17 3,15 * * * root flock -n /run/lock/sp-api-sandbox-certbot.lock /bin/sh /opt/sp-api-sandbox/deployment/docker/renew-certificates.sh >> /var/log/sp-api-sandbox-certbot.log 2>&1
EOF
sudo chmod 644 /etc/cron.d/sp-api-sandbox-certbot
sudo systemctl enable --now cron
sudo cat /etc/cron.d/sp-api-sandbox-certbot
sudo tail -n 100 /var/log/sp-api-sandbox-certbot.log
```

日志文件首次执行后才出现。将续期命令失败和外部证书到期时间纳入现有监控；cron 本身不会保证主动通知。HTTP 80 的验证路径需持续对公网开放，不能套业务 IP 限制。

## 7. 日常管理与配置修改

```bash
cd /opt/sp-api-sandbox/deployment/docker
docker compose ps
docker compose logs --tail=100 app nginx
docker compose logs -f --tail=100 app

# app.env 变更后重新创建容器，restart 不会重新注入环境变量
docker compose up -d --force-recreate app

# 修改 nginx/access.conf 后：检查再重载
docker compose exec -T nginx nginx -t
docker compose exec -T nginx nginx -s reload

# 修改源 HTTPS 模板后：重新复制并重建 Nginx，使环境替换再次执行
cp nginx/https.conf.template nginx/templates/default.conf.template
docker compose up -d --force-recreate nginx
docker compose exec -T nginx nginx -t
```

容器标准输出由 Docker 限制为每服务约 3 × 10 MB。App 的 `state/logs/requests.jsonl` 不受该限制，建议配置宿主机 logrotate：

```bash
sudo apt-get install -y logrotate
sudo tee /etc/logrotate.d/sp-api-sandbox >/dev/null <<'EOF'
/opt/sp-api-sandbox/deployment/docker/state/logs/requests.jsonl {
    su 1000 1000
    daily
    rotate 7
    compress
    missingok
    notifempty
    create 0600 1000 1000
}
/var/log/sp-api-sandbox-certbot.log {
    daily
    rotate 7
    compress
    missingok
    notifempty
    create 0600 root root
}
EOF
sudo logrotate --debug /etc/logrotate.d/sp-api-sandbox
```

App 每次日志写入都会重新打开路径，因此无需 copytruncate。该方案保留天数但不设置磁盘配额，需监控磁盘容量。

## 8. 备份与恢复

当前没有在线一致性快照和完整退出保存功能。维护时先阻断新业务请求，等待在途生成/发送请求完成；至少跨过一次 4 秒自动保存周期，并确认最近修改已在数据库文件中，再停止 App。下面的 10 秒等待只是最小缓冲，不替代确认任务结束。异常退出后的文件无法恢复未落盘数据。

备份操作会中断业务，HTTP ACME 验证仍可用：

```bash
cd /opt/sp-api-sandbox/deployment/docker
cp nginx/bootstrap.conf.template nginx/templates/default.conf.template
docker compose up -d --force-recreate nginx
# 等待既有任务结束，并检查数据已保存后继续
sleep 10
docker compose stop app

BACKUP="backups/sandbox-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
sudo tar -czf "$BACKUP" state/data state/letsencrypt .env app.env nginx/access.conf
sudo chmod 600 "$BACKUP"
sudo tar -tzf "$BACKUP"

docker compose up -d app
cp nginx/https.conf.template nginx/templates/default.conf.template
docker compose up -d --force-recreate nginx
docker compose ps
```

备份包含凭证和证书私钥，需加密后同步到团队异地存储。保留建议：7 天日备份和 4 周周备份。第一版采用维护窗口手动备份；若要定时无人值守备份，应先补数据库快照/退出保存能力。不要仅在同一服务器留一份备份。

恢复时先将可信备份复制到 `backups/`，只恢复数据的示例：

```bash
cd /opt/sp-api-sandbox/deployment/docker
read -r -p 'Backup archive path: ' BACKUP
sudo tar -tzf "$BACKUP"
cp nginx/bootstrap.conf.template nginx/templates/default.conf.template
docker compose up -d --force-recreate nginx
docker compose stop app
# 先保留当前数据库，禁止覆盖唯一副本
sudo cp -a state/data "backups/data-before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
sudo tar -xzf "$BACKUP" state/data
sudo chown -R 1000:1000 state/data
docker compose up -d app
cp nginx/https.conf.template nginx/templates/default.conf.template
docker compose up -d --force-recreate nginx
docker compose ps
```

整机迁移还需在停止 Nginx/Certbot 后恢复 `state/letsencrypt`、`.env`、`app.env`、`nginx/access.conf`，确认域名与来源限制后再启动。只解压可信备份。

## 9. 发布与回滚

在第 8 节完成备份后发布；不要在服务器上直接覆盖代码而不保留版本。先记录旧 Git 提交与旧镜像名：

```bash
cd /opt/sp-api-sandbox
git rev-parse HEAD
cd deployment/docker
grep '^APP_IMAGE=' .env
docker compose images app

cd /opt/sp-api-sandbox
git fetch origin
read -r -p 'Target Git commit or tag: ' RELEASE
git switch --detach "$RELEASE"
cd deployment/docker
nano .env
# APP_IMAGE 改为新的唯一标记，例如 local-ai-sandbox:release-002
docker compose config --quiet
docker compose build --pull app
docker compose up -d --no-deps app
docker compose ps
docker compose logs --tail=100 app
```

从已包含本部署文件的版本开始执行以上更新步骤。构建失败不会替换正在运行的容器；重建单实例时会短暂不可用。Nginx 使用 Docker DNS 重新解析 App 地址，可能有最长约 10 秒的旧地址缓存。

回滚时切回旧代码版本，将 `.env` 中的 `APP_IMAGE` 改回记录的旧镜像名，并禁止意外重建：

```bash
cd /opt/sp-api-sandbox
read -r -p 'Previous Git commit: ' PREVIOUS_RELEASE
git switch --detach "$PREVIOUS_RELEASE"
cd deployment/docker
nano .env
docker compose up -d --no-deps --no-build app
docker compose ps
docker compose logs --tail=100 app
```

保留至少上一版镜像，不要在回滚窗口执行镜像清理。代码回滚不会回滚数据；涉及数据结构变化时按第 8 节恢复对应备份。初始示例使用浮动基础镜像标签，正式发布应记录实际镜像 ID，团队需要完全可复现时固定基础镜像 digest。

## Settings 动态配置

首次部署后可在页面的 **Settings** Tab 配置 LWA（Seller ID、授权及回跳地址）、SQS、AI 和请求日志，保存后对后续请求立即生效，无需重启或重新部署。进行中的请求不受影响，已签发授权码仍保留其签发时的 Seller ID。

- `PORT`、`REGION`、`MODE`、`DB_MODE`、`DB_FILE_PATH` 仍通过环境变量配置。
- 优先级为 Settings 保存值 → 环境变量 → 程序默认值。`app.env` 可继续提供初始值；一旦某项在页面保存，后续修改它的环境变量不会覆盖已保存值。
- 配置保存在容器 `/app/data/settings.json`，对应宿主机 `state/data/settings.json`，沿用现有 data 挂载；即使业务数据库使用 memory 模式也会保留。清空业务数据不会清空设置。
- 密钥只返回“已配置/未配置”，输入留空保持原值，勾选“清空”保存后将持久化空值（不会恢复环境变量中的旧密钥）。Settings 请求体、查询参数和请求头始终从应用请求日志中隐藏。
- 文件包含运行所需的密钥原值；新建文件权限为 `0600`。请保护宿主机目录及其备份。页面/API 沿用部署的 Nginx 访问限制，不新增独立登录。
- 如需恢复环境变量配置，停止 app，备份并删除 `state/data/settings.json`，再启动 app。损坏的设置文件会阻止启动，避免悄悄使用错误配置。

## 10. 上线验收与故障排查

从已放行的调用机器执行，替换实际域名：

```bash
curl --fail https://sandbox.your-company.com/health
curl --fail https://sandbox.your-company.com/data
curl -I http://sandbox.your-company.com/
openssl s_client -connect sandbox.your-company.com:443 \
  -servername sandbox.your-company.com </dev/null 2>/dev/null \
  | openssl x509 -noout -dates -issuer -subject
```

- 页面可打开；读取数据正确；创建测试记录后 `docker compose up -d --force-recreate app`，等待健康并再次读取，确认数据保留。执行重建前先确认记录落盘。
- 从未放行来源访问业务路径应为 403；从公网访问验证探针应成功；服务器 9001 不对外开放。
- 模拟授权地址使用正确 HTTPS 域名；实际走一次授权回调。LWA 授权码等部分状态在内存中，重启后应重新授权。
- AI 生成、SQS 发送分别使用测试凭证与测试队列验证。SQS 成功仅表示消息被接收，不表示消费方已处理。
- `/health` 成功但业务读取失败：查看 App 日志和数据加载情况，不能将健康检查当作完整 E2E。
- 502：检查 `docker compose ps`、App 日志、数据目录权限和 Docker DNS 缓存。
- 403：检查 `nginx/access.conf`，确认真实请求出口 IP；不要为了排查直接改成公网 allow all。
- 证书签发失败：检查 DNS/AAAA、80 端口、验证路径以及其他占用 80/443 的服务。
- 修改模板后未生效：重新复制到 `nginx/templates/default.conf.template` 并重建 Nginx，仅 reload 不会重新执行 envsubst。
- 恢复演练至少执行一次。关闭整个环境可用 `docker compose down`，宿主机 state 目录仍保留；不要删除该目录。

参考：[Docker Ubuntu 安装](https://docs.docker.com/engine/install/ubuntu/)、[Compose 生产部署](https://docs.docker.com/compose/how-tos/production/)、[Certbot webroot 与续期](https://eff-certbot.readthedocs.io/en/stable/using.html)、[Let's Encrypt 的 80 端口要求](https://letsencrypt.org/docs/allow-port-80/)。
