-- What clients often ask an outlet, with its answers, in the order they are shown.
CREATE TABLE branch_questions (
  branch_id TEXT PRIMARY KEY NOT NULL REFERENCES branches(id),
  -- [{questionId,questionEn,answerId,answerEn}]
  items TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(items)),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
