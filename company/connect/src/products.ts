// What the company makes itself, and how each system calls it. The number is the one in Axelor.
import { readFileSync } from 'node:fs'

export type Product = {
  number: string
  /** Its code in the online shop. */
  shop?: string
  /** Clinics ask for a kind of product, and the depot keeps a brand of it. */
  clinics?: { asked: string; kept: string }
}

export const readProducts = (file: string): Product[] => {
  const list: Product[] = JSON.parse(readFileSync(file, 'utf8'))
  for (const codes of [list.map((p) => p.number), list.flatMap((p) => p.shop ?? []), list.flatMap((p) => p.clinics?.asked ?? []), list.flatMap((p) => p.clinics?.kept ?? [])]) {
    const twice = codes.find((code, i) => codes.indexOf(code) !== i)
    if (twice) throw new Error(`${file} names ${twice} twice`)
  }
  return list
}
