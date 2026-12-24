CREATE TABLE categories (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE services (
  id TEXT PRIMARY KEY NOT NULL,
  category_id TEXT NOT NULL REFERENCES categories(id),
  slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','retired')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE service_versions (
  id TEXT PRIMARY KEY NOT NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  number INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published')),
  -- A published version applies from this instant until a later one takes over.
  effective_at INTEGER,
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  summary_id TEXT NOT NULL DEFAULT '',
  summary_en TEXT NOT NULL DEFAULT '',
  includes_id TEXT NOT NULL DEFAULT '',
  includes_en TEXT NOT NULL DEFAULT '',
  prep_id TEXT NOT NULL DEFAULT '',
  prep_en TEXT NOT NULL DEFAULT '',
  aftercare_id TEXT NOT NULL DEFAULT '',
  aftercare_en TEXT NOT NULL DEFAULT '',
  price_type TEXT NOT NULL CHECK (price_type IN ('fixed','range','consultation')),
  price_min INTEGER NOT NULL CHECK (price_min >= 0),
  price_max INTEGER NOT NULL CHECK (price_max >= 0),
  client_minutes INTEGER NOT NULL CHECK (client_minutes BETWEEN 5 AND 720),
  rebook_days INTEGER CHECK (rebook_days BETWEEN 1 AND 365),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (service_id, number),
  UNIQUE (service_id, id),
  CHECK (price_min <= price_max),
  CHECK (price_type <> 'fixed' OR price_min = price_max)
) STRICT;
CREATE INDEX version_effective ON service_versions(service_id, state, effective_at);
CREATE TRIGGER version_frozen BEFORE UPDATE ON service_versions WHEN OLD.state = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TABLE service_stages (
  id TEXT PRIMARY KEY NOT NULL,
  service_version_id TEXT NOT NULL REFERENCES service_versions(id),
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('prep','hands_on','processing','rinse','cleanup')),
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 720),
  -- JSON array of {kind, capability}. 'person' means the practitioner is occupied.
  needs TEXT NOT NULL,
  UNIQUE (service_version_id, seq)
) STRICT;
CREATE TRIGGER stage_frozen_insert BEFORE INSERT ON service_stages
WHEN (SELECT state FROM service_versions WHERE id = NEW.service_version_id) = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TRIGGER stage_frozen_update BEFORE UPDATE ON service_stages
WHEN (SELECT state FROM service_versions WHERE id = OLD.service_version_id) = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TRIGGER stage_frozen_delete BEFORE DELETE ON service_stages
WHEN (SELECT state FROM service_versions WHERE id = OLD.service_version_id) = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TABLE service_options (
  id TEXT PRIMARY KEY NOT NULL,
  service_version_id TEXT NOT NULL REFERENCES service_versions(id),
  -- Options in one group are alternatives. A null group is an independent add-on.
  group_key TEXT,
  required INTEGER NOT NULL DEFAULT 0 CHECK (required IN (0,1)),
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0,
  minutes_delta INTEGER NOT NULL DEFAULT 0 CHECK (minutes_delta BETWEEN 0 AND 480),
  -- The stage that grows when this option is chosen.
  stage_kind TEXT NOT NULL DEFAULT 'hands_on' CHECK (stage_kind IN ('prep','hands_on','processing','rinse','cleanup')),
  excludes TEXT NOT NULL DEFAULT '[]',
  sort INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX option_version ON service_options(service_version_id, sort);
CREATE TRIGGER option_frozen_insert BEFORE INSERT ON service_options
WHEN (SELECT state FROM service_versions WHERE id = NEW.service_version_id) = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TRIGGER option_frozen_update BEFORE UPDATE ON service_options
WHEN (SELECT state FROM service_versions WHERE id = OLD.service_version_id) = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TRIGGER option_frozen_delete BEFORE DELETE ON service_options
WHEN (SELECT state FROM service_versions WHERE id = OLD.service_version_id) = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TABLE service_branches (
  service_id TEXT NOT NULL REFERENCES services(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  PRIMARY KEY (service_id, branch_id)
) STRICT;
CREATE INDEX service_by_branch ON service_branches(branch_id, service_id);
CREATE TABLE policies (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  number INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published')),
  effective_at INTEGER,
  -- BookingPolicy from packages/domain.
  rules TEXT NOT NULL,
  terms_id TEXT NOT NULL,
  terms_en TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (branch_id, number),
  UNIQUE (branch_id, id)
) STRICT;
CREATE TRIGGER policy_frozen BEFORE UPDATE ON policies WHEN OLD.state = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;

-- One global row per person or physical unit.
CREATE TABLE resources (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('person','chair','basin','station','room','device')),
  name TEXT NOT NULL,
  capabilities TEXT NOT NULL DEFAULT '[]',
  condition TEXT NOT NULL DEFAULT 'ready' CHECK (condition IN ('ready','cleaning','fault','retired')),
  sort INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE assignments (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  resource_id TEXT NOT NULL REFERENCES resources(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  PRIMARY KEY (branch_id, resource_id)
) STRICT;
CREATE INDEX assignment_resource ON assignments(resource_id);
CREATE TABLE staff (
  -- Same identifier as the person's resource.
  id TEXT PRIMARY KEY NOT NULL REFERENCES resources(id),
  user_id TEXT UNIQUE REFERENCES users(id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  title_id TEXT NOT NULL DEFAULT '',
  title_en TEXT NOT NULL DEFAULT '',
  bio_id TEXT NOT NULL DEFAULT '',
  bio_en TEXT NOT NULL DEFAULT '',
  languages TEXT NOT NULL DEFAULT '[]',
  specialties TEXT NOT NULL DEFAULT '[]',
  profile_state TEXT NOT NULL DEFAULT 'draft' CHECK (profile_state IN ('draft','published')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  started_on TEXT,
  ended_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE staff_skills (
  id TEXT PRIMARY KEY NOT NULL,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  service_id TEXT NOT NULL REFERENCES services(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  evidence TEXT NOT NULL DEFAULT '',
  verified_by TEXT NOT NULL,
  verified_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (staff_id, service_id, branch_id),
  FOREIGN KEY (branch_id, staff_id) REFERENCES assignments(branch_id, resource_id)
) STRICT;
CREATE INDEX skill_service ON staff_skills(branch_id, service_id);
