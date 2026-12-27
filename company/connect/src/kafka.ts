import { Admin, Consumer, Producer, stringDeserializers, stringSerializers } from '@platformatic/kafka'
import type { Incoming, Publish } from './connector.ts'
import { topics } from './messages.ts'

const bootstrapBrokers = [process.env.KAFKA ?? '127.0.0.1:9092']

/** Kafka keeps the newest message for each key for good, so a connector that starts from nothing learns everything that counts. */
export async function makeTopics() {
  const admin = new Admin({ clientId: 'connect', bootstrapBrokers })
  const missing = async () => {
    const there = await admin.listTopics()
    return Object.values(topics).filter((topic) => !there.includes(topic))
  }
  try {
    const wanted = await missing()
    if (wanted.length) await admin.createTopics({ topics: wanted, partitions: 3, replicas: 1, configs: [{ name: 'cleanup.policy', value: 'compact' }] })
  } catch (error) {
    // Another connector made them at the same moment.
    if ((await missing()).length) throw error
  } finally {
    await admin.close()
  }
}

export async function open(name: string, listens: string[]) {
  const producer = new Producer({ clientId: name, bootstrapBrokers, serializers: stringSerializers, acks: -1 })
  const consumer = new Consumer({ groupId: name, clientId: name, bootstrapBrokers, deserializers: stringDeserializers })
  const stream = await consumer.consume({ topics: listens, autocommit: false, mode: 'committed', fallbackMode: 'earliest' })
  const publish: Publish = async (topic, key, message) => {
    await producer.send({ messages: [{ topic, key, value: JSON.stringify(message) }] })
  }
  async function* incoming(): AsyncGenerator<Incoming & { done: () => Promise<void> }> {
    for await (const { topic, key, value, commit } of stream) {
      let message: unknown = value
      try {
        message = JSON.parse(value)
      } catch { /* the connector refuses it */ }
      yield { topic, key, message, done: async () => { await commit() } }
    }
  }
  return { publish, incoming, close: async () => { await stream.close(); await consumer.close(); await producer.close() } }
}
