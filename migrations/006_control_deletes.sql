-- Telling MultiPaaS Control to delete its copies. Such a row has to outlive the account, so nothing here goes with the
-- account by itself any more: src/control/outbox.ts removes its rows.
alter table control_outbox
  drop constraint control_outbox_user_id_fkey,
  drop constraint control_outbox_kind_check,
  add constraint control_outbox_kind_check check (kind in ('request', 'payment', 'delete'));
