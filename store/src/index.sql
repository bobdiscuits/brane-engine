-- Rebuildable data. No foreign keys from authoritative history into the index.
DROP TABLE IF EXISTS tri;
DROP TABLE IF EXISTS edges;
DROP TABLE IF EXISTS tags;
DROP TABLE IF EXISTS link_keys;
DROP TABLE IF EXISTS docs;
CREATE TABLE docs(
    id INTEGER PRIMARY KEY REFERENCES notes,
    folded_path TEXT NOT NULL,
    terms TEXT NOT NULL,
    aliases TEXT NOT NULL
);
-- Rust generates every key and decides which namespace is probed first.
-- The literal bit lets an exact filename take precedence over a stem or alias.
CREATE TABLE link_keys(
    qualified INTEGER NOT NULL,
    key TEXT NOT NULL,
    id INTEGER NOT NULL REFERENCES docs,
    literal INTEGER NOT NULL,
    PRIMARY KEY(qualified,key,id)
) WITHOUT ROWID;
CREATE VIRTUAL TABLE tri USING fts5(
    terms, content=docs, content_rowid=id,
    tokenize='trigram case_sensitive 1', detail=none, columnsize=0
);
CREATE TABLE tags(
    tag TEXT NOT NULL,
    id INTEGER NOT NULL REFERENCES docs ON DELETE CASCADE,
    PRIMARY KEY(id,tag)
) WITHOUT ROWID;
CREATE TABLE edges(
    src INTEGER NOT NULL REFERENCES docs ON DELETE CASCADE,
    ord INTEGER NOT NULL,
    target TEXT NOT NULL,
    relative INTEGER NOT NULL,
    dst INTEGER REFERENCES notes,
    candidates INTEGER NOT NULL,
    line INTEGER NOT NULL,
    quote TEXT NOT NULL,
    PRIMARY KEY(src,ord)
) WITHOUT ROWID;
CREATE INDEX backlinks ON edges(dst,src,ord) WHERE dst IS NOT NULL;
