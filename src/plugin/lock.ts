/**
 * Fila por integração, no escopo do módulo: rotação automática e troca manual das instâncias do plugin
 * no mesmo processo passam por ela. Entre processos diferentes não há trava.
 */
const locks = new Map<string, Promise<void>>()

export async function withIntegrationLock<T>(integrationID: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(integrationID) ?? Promise.resolve()
  const run = previous.then(task)
  const tail = run.then(
    () => undefined,
    () => undefined,
  )
  locks.set(integrationID, tail)
  try {
    return await run
  } finally {
    if (locks.get(integrationID) === tail) locks.delete(integrationID)
  }
}
