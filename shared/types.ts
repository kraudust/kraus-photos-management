export const STATUSES = ['Booked', 'Shot', 'Editing', 'Delivered'] as const
export type Status = (typeof STATUSES)[number]
export const TIME_TYPES = ['Photoshoot', 'Editing', 'TV Editing', 'Overhead', 'Travel'] as const
export type TimeType = (typeof TIME_TYPES)[number]
export const CATEGORIES = [
  'Software', 'Equipment', 'Supplies', 'Shoot costs', 'Licenses', 'Advertising and web', 'Insurance', 'Travel and lodging', 'Other',
] as const
export const MAX_PDF_BYTES = 20 * 1024 * 1024
/** The app doesn't ask for missing hours or mileage on shoots before this. */
export const TIME_TRACKED_SINCE = '2026-01-01'

interface Saved { id: string; version: number }

export interface ContactInput {
  first: string
  last: string
  email: string
  phone: string
  notes: string
  onEmailList: boolean
}
export interface Contact extends ContactInput, Saved {}

export interface ShootInput {
  contactId: string
  name: string
  type: string
  date: string
  /** When the photos are due to the client, or blank. */
  dueDate: string
  place: string
  priceCents: number
  status: Status
}
export interface Shoot extends ShootInput, Saved {
  timeUnknown: boolean
  noMileage: boolean
  cancelled: boolean
}

export interface Contract {
  id: string
  shootId: string
  name: string
  size: number
  createdAt: string
}

/** A refund is a payment with a negative amount. */
export interface PaymentInput { shootId: string; date: string; amountCents: number; note: string }
export interface Payment extends PaymentInput, Saved { createdAt: string }

export interface ExpenseInput { shootId: string | null; date: string; what: string; category: string; amountCents: number }
export interface Expense extends ExpenseInput, Saved {}

/** milesX100 is hundredths of a mile, so 32.8 miles is 3280. */
export interface TripInput { shootId: string | null; date: string; place: string; milesX100: number }
export interface Trip extends TripInput, Saved {}

/** A place you drive to. milesX100 is the usual round trip, which is only null on places carried over from before miles were required. */
export interface LocationInput { name: string; milesX100: number | null; address: string }
export interface Location extends LocationInput, Saved {}

export interface TimeInput { shootId: string | null; date: string; type: TimeType; minutes: number }
export interface TimeEntry extends TimeInput, Saved { person: string; source: 'Timer' | 'Typed in' }

export interface Timer { shootId: string | null; type: TimeType; startedAt: string }

export interface ShootType { name: string; priceCents: number; deliveryWeeks: number }
/** Hundredths of a percent: 610 is 6.1%. */
export interface TaxRate { startsOn: string; stateBp: number; cityBp: number }
/** Tenths of a cent per mile: 725 is 72.5 cents. */
export interface MileageRate { startsOn: string; tenthCents: number }

export interface FiledQuarter {
  /** Written like 2026-Q3. */
  quarter: string
  filedOn: string
  collectedCents: number
  tipsCents: number
  grossCents: number
  taxCents: number
}
export interface Backup { at: string; kind: string; who: string }

/** Everything kept in a backup's restore file. */
export interface Records {
  contacts: Contact[]
  shoots: Shoot[]
  contracts: Contract[]
  payments: Payment[]
  expenses: Expense[]
  trips: Trip[]
  locations: Location[]
  time: TimeEntry[]
  types: ShootType[]
  taxRates: TaxRate[]
  mileageRates: MileageRate[]
  filed: FiledQuarter[]
}
export interface Data extends Records {
  user: string
  timer: Timer | null
  lastBackup: Backup | null
}

export type Kind = 'contact' | 'shoot' | 'contract' | 'payment' | 'expense' | 'trip' | 'time' | 'location'
export interface Deleted { kind: Kind; id: string; label: string; deletedAt: string }
export interface Change {
  id: number
  at: string
  who: string
  action: string
  kind: string
  recordId: string
  label: string
  /** Names of the fields an edit changed. */
  fields: string[]
}
/** Body of a 409 reply when a new contact looks like one already saved. */
export interface DuplicateReply { error: string; duplicates: Contact[] }
