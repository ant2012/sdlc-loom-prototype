// What the company makes itself, and how each system calls it. The number is the one in Axelor.
import { readFileSync } from 'node:fs'
import type { Customer } from './messages.ts'

export type Product = { number: string } & Partial<Record<Customer, string>>

export const readProducts = (file: string): Product[] => {
  const list: Product[] = JSON.parse(readFileSync(file, 'utf8'))
  for (const name of ['number', 'shop', 'clinics'] as const) {
    const codes = list.flatMap((p) => p[name] ?? [])
    if (new Set(codes).size < codes.length) throw new Error(`${file} names the same product twice under "${name}"`)
  }
  return list
}
