import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));

function compilerOptionsFromTsconfig(): ts.CompilerOptions {
  const configPath = ts.findConfigFile(projectRoot, (path) => ts.sys.fileExists(path));
  if (configPath === undefined) throw new Error("tsconfig.json not found");
  const read = ts.readConfigFile(configPath, (path) => ts.sys.readFile(path));
  if (read.error !== undefined)
    throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, "\n"));
  const config: unknown = read.config;
  return ts.parseJsonConfigFileContent(config, ts.sys, projectRoot).options;
}

function typeErrorCodes(source: string): number[] {
  const fileName = join(projectRoot, "virtual-check.ts");
  const options = { ...compilerOptionsFromTsconfig(), noEmit: true, incremental: false };
  const host = ts.createCompilerHost(options);
  const readFromDisk = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name === fileName
      ? ts.createSourceFile(name, source, languageVersion)
      : readFromDisk(name, languageVersion, ...rest);
  const program = ts.createProgram([fileName], options, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => diagnostic.code);
}

describe("strict typing", () => {
  it("rejects an untyped parameter (implicit any)", () => {
    expect(typeErrorCodes("export function double(n) { return n * 2; }\n")).toContain(7006);
  });

  it("accepts a typed parameter", () => {
    expect(typeErrorCodes("export function double(n: number) { return n * 2; }\n")).toEqual([]);
  });

  it("makes explicit any a lint error in TypeScript source", async () => {
    const eslint = new ESLint({ cwd: projectRoot });
    const config = (await eslint.calculateConfigForFile("src/example.ts")) as {
      rules: Record<string, unknown[]>;
    };
    expect(config.rules["@typescript-eslint/no-explicit-any"]?.[0]).toBe(2);
  });
});
