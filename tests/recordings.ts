import type { Recording } from '../src/2023/rejoin'
import { packContact, unpackContact } from '../src/2023/trafficWorker'

/** A recording as it comes back from the worker: copied, not shared. */
export const posted = (recording: Recording[]): Recording[] =>
  structuredClone(
    recording.map(({ contact, ...rest }) => ({ ...rest, contact: packContact(contact) })),
  ).map(({ contact, ...rest }) => ({ ...rest, contact: unpackContact(contact) }))
