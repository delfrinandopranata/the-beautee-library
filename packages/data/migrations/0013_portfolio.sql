-- Taking a photo down also takes down every picture made from it.
CREATE INDEX photo_parent ON photos(parent_id) WHERE parent_id IS NOT NULL;
-- Files that still have to be deleted.
CREATE INDEX photo_to_delete ON photos(removed_at) WHERE state = 'withdrawn';
