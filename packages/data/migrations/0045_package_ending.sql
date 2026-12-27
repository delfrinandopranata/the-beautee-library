-- Packages that end soon, for the message to their clients.
CREATE INDEX package_ends ON packages(expires_at) WHERE state = 'active';
