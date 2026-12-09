import { UserError } from './errors';
let pending = 0;
let switching = false;
export function beginOperation() {
  if (switching) throw new UserError('正在切换软件版本，请等待页面重新载入。');
  pending++;
  let ended = false;
  return () => {
    if (!ended) {
      pending--;
      ended = true;
    }
  };
}
export async function operation<T>(action: () => Promise<T>): Promise<T> {
  const end = beginOperation();
  try {
    return await action();
  } finally {
    end();
  }
}
export function pendingOperations() {
  return pending;
}
export function lockForUpdate() {
  if (pending || switching)
    throw new UserError('本页有正在执行的数据操作，请完成后再更新。');
  switching = true;
  return () => {
    switching = false;
  };
}
