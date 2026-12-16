PRAGMA application_id=0x42524e45;
PRAGMA user_version=2;
-- This binding is local to one machine and excluded from portable exports.
CREATE TABLE binding(singleton INTEGER PRIMARY KEY CHECK(singleton=1), root TEXT NOT NULL);
CREATE TABLE notes(id INTEGER PRIMARY KEY CHECK(id>0), path TEXT NOT NULL UNIQUE);
CREATE TABLE revisions(rev INTEGER PRIMARY KEY CHECK(rev>0), observed INTEGER NOT NULL, members INTEGER NOT NULL CHECK(members>=0));
-- A null body means the path disappeared. Earlier bodies remain recoverable.
CREATE TABLE events(
    id INTEGER NOT NULL REFERENCES notes,
    rev INTEGER NOT NULL REFERENCES revisions,
    body TEXT,
    crc INTEGER NOT NULL,
    PRIMARY KEY(id,rev)
) WITHOUT ROWID;
CREATE INDEX event_order ON events(rev,id);
CREATE VIEW head AS
    SELECT n.id,n.path,e.body,e.rev FROM notes n JOIN events e ON e.id=n.id
    WHERE e.rev=(SELECT MAX(rev) FROM events WHERE id=n.id) AND e.body IS NOT NULL;
