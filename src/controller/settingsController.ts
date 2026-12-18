import type { Request, Response } from "express";
import { settingsStore, SettingsValidationError } from "../service/settings.js";

export function getSettings(_request: Request, response: Response): void {
  response.setHeader("Cache-Control", "no-store");
  response.json({ fields: settingsStore.describe() });
}

export function saveSettings(request: Request, response: Response): void {
  response.setHeader("Cache-Control", "no-store");
  try {
    settingsStore.save(request.body as unknown);
    response.json({ fields: settingsStore.describe() });
  } catch (error) {
    response.status(error instanceof SettingsValidationError ? 400 : 500).json({
      error: error instanceof SettingsValidationError ? error.message : "Unable to save Settings. Check data directory permissions.",
    });
  }
}
