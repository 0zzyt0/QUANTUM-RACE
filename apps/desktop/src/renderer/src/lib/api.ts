import type { IpcMethod, IpcRequest, IpcResult } from '../../../shared/ipc';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Typed call into the main process. Throws ApiError on failure. */
export async function api<T>(method: IpcMethod, payload?: IpcRequest<typeof method>): Promise<T> {
  const res = (await window.quantum.invoke(method, payload)) as IpcResult<T>;
  if (!res.ok) throw new ApiError(res.error.code, res.error.message);
  return res.data;
}
