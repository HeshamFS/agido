BEGIN;

CREATE TABLE IF NOT EXISTS crew_quiesced_tasks (
  task_id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  turn_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS crew_quiesce_runs (
  at timestamptz PRIMARY KEY DEFAULT now()
);

INSERT INTO crew_quiesce_runs DEFAULT VALUES;

CREATE TEMPORARY TABLE crew_quiesce_turns ON COMMIT DROP AS
SELECT u.id, u.owner_id
FROM turns u
JOIN crew_turns ct ON ct.owner_id = u.owner_id AND ct.turn_id = u.id
WHERE u.status IN ('queued', 'running', 'waiting')
  AND (ct.agent_id IS NOT NULL OR ct.place IN ('group', 'note'));

CREATE TEMPORARY TABLE crew_quiesce_tasks ON COMMIT DROP AS
SELECT t.id, t.owner_id, t.turn_id
FROM tasks t
JOIN crew_turns ct ON ct.owner_id = t.owner_id AND ct.turn_id = t.turn_id
WHERE ct.agent_id IS NOT NULL OR ct.place IN ('group', 'note');

UPDATE tasks t
SET state = 'cancelled', next_check = NULL, wake_check = NULL, closed_at = now(), updated_at = now()
FROM crew_quiesce_tasks q
WHERE t.owner_id = q.owner_id AND t.id = q.id AND t.state = 'open';

INSERT INTO crew_quiesced_tasks (task_id, owner_id, turn_id)
SELECT id, owner_id, turn_id FROM crew_quiesce_tasks
ON CONFLICT (task_id) DO UPDATE SET owner_id = EXCLUDED.owner_id, turn_id = EXCLUDED.turn_id, at = now();

UPDATE tasks t
SET turn_id = NULL
FROM crew_quiesce_tasks q
WHERE t.owner_id = q.owner_id AND t.id = q.id;

UPDATE approvals a
SET status = 'expired'
FROM crew_turns ct
WHERE ct.owner_id = a.owner_id AND ct.turn_id = a.turn_id AND a.status = 'pending'
  AND (ct.agent_id IS NOT NULL OR ct.place IN ('group', 'note'));

UPDATE card_interactions c
SET status = 'cancelled', updated_at = now()
FROM crew_turns ct
WHERE ct.owner_id = c.owner_id AND ct.turn_id = c.turn_id AND c.status = 'open'
  AND (ct.agent_id IS NOT NULL OR ct.place IN ('group', 'note'));

UPDATE turns u
SET status = 'cancelled', finished_at = now()
FROM crew_quiesce_turns q
WHERE u.owner_id = q.owner_id AND u.id = q.id;

UPDATE threads th
SET chat_restarted_at = now(), chat_cleared_at = now(), updated_at = now()
WHERE EXISTS (
  SELECT 1 FROM messages m
  JOIN crew_turns ct ON ct.owner_id = m.owner_id AND ct.turn_id = m.turn_id
  WHERE m.owner_id = th.owner_id AND m.thread_id = th.id
    AND (ct.agent_id IS NOT NULL OR ct.place IN ('group', 'note'))
);

COMMIT;
