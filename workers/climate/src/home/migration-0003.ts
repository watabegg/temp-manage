export const migration0003 = `
 CREATE TABLE IF NOT EXISTS optimizer_state(id TEXT PRIMARY KEY, at TEXT NOT NULL, data_json TEXT NOT NULL);
`;
