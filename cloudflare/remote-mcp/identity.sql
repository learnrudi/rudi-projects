CREATE TABLE IF NOT EXISTS mcp_identity_links (
  issuer TEXT NOT NULL,
  owner TEXT NOT NULL,
  alternate TEXT NOT NULL CHECK (alternate <> owner),
  generation TEXT NOT NULL,
  attempt TEXT NOT NULL,
  owner_subject TEXT NOT NULL,
  alternate_subject TEXT,
  expires INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','active','revoked')),
  CHECK (state <> 'active' OR (alternate_subject IS NOT NULL AND alternate_subject <> owner_subject)),
  PRIMARY KEY (issuer,owner),
  UNIQUE (issuer,alternate)
);
