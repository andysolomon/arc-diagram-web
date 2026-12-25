-- A diagram someone shared. `token_hash` lets whoever made it change or delete it.
CREATE TABLE links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  body TEXT NOT NULL,
  svg TEXT,
  text TEXT,
  png BLOB,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- A change an agent asked someone to look at. `token_hash` lets the agent read the answer.
CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  body TEXT NOT NULL,
  decision TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX reviews_expiry ON reviews (expires_at);
