// The only Node APIs the tests use (reading source files, walking src/, the build env, building zips); declared here so the project needs no @types/node.
declare module "node:fs" {
  export function readFileSync(path: URL | string, encoding: "utf8"): string;
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { isDirectory(): boolean };
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
declare module "node:zlib" {
  export function crc32(data: Uint8Array): number;
  export function deflateRawSync(data: Uint8Array): Uint8Array;
  export function inflateRawSync(data: Uint8Array): Uint8Array;
}
declare const process: { env: Record<string, string | undefined>; cwd(): string };
