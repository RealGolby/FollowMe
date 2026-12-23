-- A script is one text, or a list of scenes. It has scenes only when someone split it.
ALTER TABLE scripts ADD COLUMN text TEXT NOT NULL DEFAULT '';
DELETE FROM scenes WHERE script_id NOT IN (SELECT script_id FROM scenes WHERE trim(spoken || visual || on_screen) <> '');
