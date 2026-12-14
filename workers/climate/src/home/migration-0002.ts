export const migration0002 = `
 CREATE INDEX jobs_lease ON jobs(status,lease_until);
 CREATE INDEX jobs_at ON jobs(at);
 CREATE INDEX saved_requests_at ON saved_requests(at);
 CREATE INDEX forecasts_nights ON forecasts(at) WHERE json_extract(input_snapshot,'$.nightId') IS NOT NULL;
 ALTER TABLE notifications ADD COLUMN delivery_epoch TEXT;
`;
