export function notImplemented(member: string, workOrder: string): never {
  throw new Error(`ElysiaAdapter: ${member} is not implemented (${workOrder})`);
}
