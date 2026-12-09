-- Apre yon restorasyon (restore.sh kouri l otomatikman).
-- Kès yo kenbe yon "cursor" (dènye vèsyon yo resevwa). Baz ki sot retabli a gen vèsyon ki pi piti
-- pase cursor sa yo: san etap sa a, kès yo pa t ap janm resevwa done ki retabli yo (ni pri ni stock).
-- Nou bay chak liy ki sinkwonize yon nouvo vèsyon pi wo pase nenpòt cursor, pou chak kès rechaje tout.
-- :before = valè sync_version_seq anvan restorasyon an (0 si baz la te vid / nouvo sèvè).
\set ON_ERROR_STOP on
BEGIN;
-- Majin 1 milya: kouvri chanjman sèvè ki te pèdi a te ka fè apre sovgad la (ka nouvo sèvè apre yon dezas).
SELECT setval('sync_version_seq', greatest((SELECT last_value FROM sync_version_seq), :before) + 1000000000);
UPDATE settings    SET version = nextval('sync_version_seq');
UPDATE devices     SET version = nextval('sync_version_seq');
UPDATE users       SET version = nextval('sync_version_seq');
UPDATE categories  SET version = nextval('sync_version_seq');
UPDATE suppliers   SET version = nextval('sync_version_seq');
UPDATE customers   SET version = nextval('sync_version_seq');
UPDATE products    SET version = nextval('sync_version_seq');
-- Nivo stock yo voye pou pwodwi ki gen mouvman apre cursor la: tout mouvman yo resevwa yon nouvo vèsyon.
UPDATE stock_moves SET version = nextval('sync_version_seq');
COMMIT;
