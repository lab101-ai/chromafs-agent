function fsError(code: string, message: string): Error {
  const err = new Error(message);
  (err as any).code = code;
  return err;
}

export const erofs = () => fsError("EROFS", "EROFS: read-only file system");
export const enoent = (path: string) => fsError("ENOENT", `ENOENT: no such file or directory, '${path}'`);
export const enotdir = (path: string) => fsError("ENOTDIR", `ENOTDIR: not a directory, '${path}'`);
export const eisdir = (path: string) => fsError("EISDIR", `EISDIR: illegal operation on a directory, '${path}'`);
