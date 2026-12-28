CREATE TABLE IF NOT EXISTS workspace_profiles (
  issuer TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  photo TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version>0),
  PRIMARY KEY(issuer,email)
);
