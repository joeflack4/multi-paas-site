import type { Db } from '../db.js'
import type { Mode } from './types.js'

export interface Customer {
  customerId: string
  openCheckoutId: string | null
}

export async function findCustomer(db: Db, userId: string, mode: Mode): Promise<Customer | null> {
  const { rows } = await db.query<Customer>(
    `select customer_id as "customerId", open_checkout_id as "openCheckoutId"
     from payment_customers where user_id = $1 and mode = $2`,
    [userId, mode],
  )
  return rows[0] ?? null
}

export async function saveCustomer(db: Db, userId: string, mode: Mode, customerId: string) {
  await db.query(
    'insert into payment_customers (user_id, mode, customer_id) values ($1, $2, $3) on conflict (user_id, mode) do nothing',
    [userId, mode, customerId],
  )
  return (await findCustomer(db, userId, mode))!
}

export async function setOpenCheckout(db: Db, userId: string, mode: Mode, checkoutId: string) {
  await db.query('update payment_customers set open_checkout_id = $3 where user_id = $1 and mode = $2', [
    userId,
    mode,
    checkoutId,
  ])
}

/** For the stand-in: one checkout at a time for each account. Use only the given connection inside. */
export const lockAccount = (db: Db, userId: string) =>
  db.query('select pg_advisory_xact_lock(hashtext($1))', [`checkout:${userId}`])
