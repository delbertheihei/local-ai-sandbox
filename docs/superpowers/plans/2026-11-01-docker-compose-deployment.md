# Docker Compose Deployment Implementation Plan

**Goal:** 为当前沙箱提供单机 Docker Compose、Nginx、Certbot 部署文件及完整中文操作说明。

**Architecture:** App 单实例，宿主机目录保存 LokiJS 数据；Nginx 反向代理；Certbot webroot 首次签发，宿主机定时续期。沿用已在聊天中确认的部署方案。

**Tech Stack:** Node.js 22、Docker Compose、Nginx、Certbot。

## Tasks

- [x] 添加多阶段 Dockerfile、构建排除配置、Compose 及环境示例。
- [x] 添加 HTTP 引导和 HTTPS 模板、来源限制及续期脚本。
- [x] 编写中文 README，涵盖安装、首次签发、更新、回滚、备份恢复、验收与限制。
- [x] 校验 YAML、脚本和应用构建，检查密钥及运行数据不进入镜像或 Git；记录 Docker 运行验证限制。

## Verification

- TypeScript 构建、Compose YAML 解析与 Prettier 检查通过。
- 按用户最新要求停止 Docker 验证，不将镜像构建、Nginx 容器启动或证书签发标记为通过。
- Docker/证书实际运行验收命令保留在部署 README 中，供服务器部署时执行。

## Review focus

- 证书不存在时 HTTP 配置可独立启动，不依赖 App 健康。
- ACME 验证不受业务来源限制，HTTPS 默认拒绝未授权来源。
- 完整挂载证书目录，保留 live 到 archive 的符号链接。
- App 重建后 Nginx 重新解析服务地址，续期脚本失败返回非零。
- 不把延长停止时间误称为已实现数据库优雅退出；文档明确当前持久化限制。
