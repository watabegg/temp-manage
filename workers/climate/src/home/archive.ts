import type * as DTO from "../generated/contracts";
import * as V from "../generated/validators";
import { Repository, initialRuntime } from "./repository";
import { iso } from "../domain/types";
// Offline restoration helper only. There is deliberately no restore/debug HTTP endpoint.
export function restoreArchive(
  repo: Repository,
  page: DTO.ExportPage,
  now: number,
): void {
  if (!V.ExportPage(page)) throw new Error("invalid_archive");
  repo.atomic(() => {
    repo.updateSettings(page.settings.settings, repo.settings().version + 1);
    for (const record of page.records) {
      const d = record.data;
      switch (record.type) {
        case "sensor": {
          const s = record.data;
          repo.sensor(Math.floor(Date.parse(s.fetchedAt) / 60000), s);
          break;
        }
        case "weather":
          repo.put(
            "weather",
            crypto.randomUUID(),
            record.data.fetchedAt,
            record.data,
          );
          break;
        case "presence":
          repo.appendPresence(record.data, false);
          break;
        case "command": {
          const c = { ...record.data };
          if (c.result === "issuing" || c.result === "prepared") {
            c.result = "outcome_unknown";
            c.errorCode = "process_interrupted";
            c.completedAt = iso(now);
            c.messageJa = "復元前の指示結果は不明です。再配信はしません。";
          }
          if (!repo.command(c.commandId))
            repo.insertCommand("restored:" + c.commandId, "restored", c);
          break;
        }
        case "decision":
          if (
            !repo.storage.sql
              .exec<{ id: string }>(
                "SELECT id FROM decisions WHERE id=?",
                record.data.decisionId,
              )
              .toArray().length
          )
            repo.decision(record.data, {}, null, "restored", {});
          break;
        case "notification": {
          const n = { ...record.data };
          if (["pending", "sending", "failed"].includes(n.status))
            n.status = "expired";
          repo.storage.sql.exec(
            "INSERT OR IGNORE INTO notifications(id,episode_id,kind,status,attempts,next_attempt_at,expires_at,generation,at,data_json,delivery_epoch) VALUES(?,?,?,?,0,0,?,0,?,?,NULL)",
            n.notificationId,
            n.awayEpisodeId ?? n.notificationId,
            n.kind,
            n.status,
            Date.parse(n.expiresAt),
            n.createdAt,
            JSON.stringify(n),
          );
          break;
        }
        case "forecast": {
          const f = record.data;
          repo.storage.sql.exec(
            "INSERT OR IGNORE INTO forecasts(id,at,due_at,data_json,input_snapshot,baseline_c,evaluated_at) VALUES(?,?,?,?,?,?,?)",
            f.id,
            f.issuedAt,
            f.dueAt,
            JSON.stringify({ ...f, intervened: true, evaluatedAt: iso(now) }),
            "{}",
            f.temperatureC,
            iso(now),
          );
          break;
        }
        case "forecast_metrics":
          repo.put(
            "forecast_metrics",
            crypto.randomUUID(),
            record.data.windowTo,
            record.data,
          );
          break;
        case "feedback":
          repo.put(
            "feedback",
            record.data.feedbackId,
            record.data.observedAt,
            record.data,
          );
          break;
      }
    }
    for (const model of page.predictionModels)
      repo.storage.sql.exec(
        "INSERT OR IGNORE INTO prediction_models(id,at,data_json) VALUES(?,?,?)",
        model.modelId,
        model.trainedAt,
        JSON.stringify(model),
      );
    // Drop active jobs and registration. Fresh epoch/evidence and arming are required after any restore.
    repo.storage.sql.exec(
      "UPDATE jobs SET status='failed' WHERE status IN ('claimed','running')",
    );
    repo.storage.sql.exec("DELETE FROM push_registration");
    const state = initialRuntime(now);
    state.control.mode = "shadow";
    repo.save(state);
  });
}
export function parseArchiveCsv(
  text: string,
): Array<{ type: string; at: string; data: unknown }> {
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        value += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else value += c;
    } else if (c === "," || c === "\r" || c === "\n") {
      row.push(value);
      value = "";
      closed = false;
      if (c !== ",") {
        if (c === "\r" && text[++i] !== "\n") throw new Error("invalid_csv");
        rows.push(row);
        row = [];
      }
    } else if (c === '"') {
      if (value || closed) throw new Error("invalid_csv");
      quoted = true;
    } else {
      if (closed) throw new Error("invalid_csv");
      value += c;
    }
  }
  if (quoted) throw new Error("invalid_csv");
  if (value || row.length || closed) rows.push([...row, value]);
  if (
    rows.shift()?.join(",") !== "schemaVersion,type,at,dataJson" ||
    rows.length > 1009
  )
    throw new Error("invalid_csv");
  let settings = 0,
    models = 0,
    records = 0;
  const result = rows.map((row) => {
    if (row.length !== 4 || row[0] !== "1" || !V.CommonTimestamp(row[2]))
      throw new Error("invalid_csv");
    const type = row[1]!,
      data: unknown = JSON.parse(row[3]!);
    if (type === "settings") {
      settings++;
      if (!V.SettingsResponse(data)) throw new Error("invalid_settings");
    } else if (type === "prediction_model") {
      models++;
      if (!V.PredictionModel(data)) throw new Error("invalid_model");
    } else {
      records++;
      if (!V.ExportRecord({ type, data })) throw new Error("invalid_record");
    }
    return { type, at: row[2]!, data };
  });
  if (settings !== 1 || models > 8 || records > 1000)
    throw new Error("invalid_counts");
  return result;
}
