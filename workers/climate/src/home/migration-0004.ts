export const migration0004 = `
 CREATE INDEX IF NOT EXISTS commands_state ON commands(at DESC,generation DESC)
 WHERE status IN ('api_accepted','issuing','outcome_unknown');
`;
