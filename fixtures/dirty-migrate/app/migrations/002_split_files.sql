ALTER TABLE assets ADD COLUMN storage_state TEXT NOT NULL DEFAULT 'legacy';

CREATE TABLE asset_files (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL
);

INSERT INTO asset_files (id, asset_id, path, size_bytes, sha256, status)
SELECT 'file-' || id, id, upload_path, size_bytes, sha256, 'migrated'
FROM assets;

UPDATE assets SET storage_state = 'active';
