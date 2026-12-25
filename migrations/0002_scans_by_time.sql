-- Stats over every link at once filter on the scan time alone, which the
-- (link_id, scanned_at) index cannot serve.
CREATE INDEX scans_time ON scans (scanned_at);
