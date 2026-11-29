BEGIN;

CREATE TEMPORARY TABLE crew_quiesce_turns ON COMMIT DROP AS
SELECT u.id, u.owner_id
FROM turns u
JOIN crew_turns ct ON ct.owner_id = u.owner_id AND ct.turn_id = u.id
WHERE u.status IN ('queued', 'running', 'waiting')
  AND (ct.agent_id IS NOT NULL OR ct.place IN ('group', 'note'));

UPDATE tasks t
SET state = 'cancelled', next_check = NULL, wake_check = NULL, closed_at = now(), updated_at = now()
FROM crew_turns ct
WHERE ct.owner_id = t.owner_id AND ct.turn_id = t.turn_id
  AND t.state = 'open'
  AND (ct.agent_id IS NOT NULL OR ct.place IN ('group', 'note'));

UPDATE approvals a
SET status = 'expired'
FROM crew_quiesce_turns q
WHERE a.owner_id = q.owner_id AND a.turn_id = q.id AND a.status = 'pending';

UPDATE turns u
SET status = 'cancelled', finished_at = now()
FROM crew_quiesce_turns q
WHERE u.owner_id = q.owner_id AND u.id = q.id;

COMMIT;
