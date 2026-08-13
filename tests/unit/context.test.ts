import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  buildRoleContext,
  normalizeResponseFiles,
  resolvePermittedPaths
} from "../../src/orchestration/context.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): { root: string; outside: string } {
  const root = mkdtempSync(join(tmpdir(), "three-aimigos-context-"));
  const outside = mkdtempSync(join(tmpdir(), "three-aimigos-outside-"));
  roots.push(root, outside);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "README.md"), "readme");
  writeFileSync(join(root, "src", "architect.ts"), "export {};");
  writeFileSync(join(root, "src", "index.ts"), "export {};");
  writeFileSync(join(root, "src", "verified.ts"), "export {};");
  writeFileSync(join(root, "src", "mockup.png"), "fixture");
  writeFileSync(join(outside, "secret.txt"), "secret");
  return { root, outside };
}

describe("workflow context scope", () => {
  it("normalizes existing in-root paths and minimizes an explicit manifest by role", () => {
    const { root } = fixture();
    const absoluteReadme = resolve(root, "README.md");
    const context = buildRoleContext({
      projectRoot: root,
      permittedPaths: ["src", absoluteReadme],
      wholeRepository: false,
      role: "architect",
      manifest: {
        entries: [
          { kind: "file", path: "src/architect.ts", roles: ["architect", "auditor"] },
          { kind: "media", path: "src/mockup.png", roles: ["visionary"] },
          { kind: "file", path: absoluteReadme, roles: ["architect"] }
        ],
        priorDecisions: [
          { summary: "Keep the public API stable", roles: ["architect", "auditor"] },
          { summary: "Explore a new visual direction", roles: ["visionary"] }
        ]
      }
    });

    expect(context).toEqual({
      wholeRepository: false,
      entries: [
        { kind: "file", path: "src/architect.ts" },
        { kind: "file", path: "README.md" }
      ],
      priorDecisions: ["Keep the public API stable"]
    });
    expect(resolvePermittedPaths({
      projectRoot: root,
      permittedPaths: ["src", absoluteReadme],
      wholeRepository: false
    })).toEqual([resolve(root, "src"), absoluteReadme]);
  });

  it.each([
    "../outside.ts",
    "src/../outside.ts",
    (root: string) => resolve(root, "..", "outside.ts")
  ])("rejects traversal or absolute escape", (candidate) => {
    const { root } = fixture();
    const path = typeof candidate === "function" ? candidate(root) : candidate;
    expect(() => resolvePermittedPaths({
      projectRoot: root,
      permittedPaths: [path],
      wholeRepository: false
    })).toThrow(/project scope/i);
  });

  it("rejects missing paths and filesystem links that resolve outside the real project root", () => {
    const { root, outside } = fixture();
    symlinkSync(outside, join(root, "escaped"), "junction");
    symlinkSync(outside, join(root, "src", "escaped"), "junction");

    expect(() => resolvePermittedPaths({
      projectRoot: root,
      permittedPaths: ["missing"],
      wholeRepository: false
    })).toThrow(/resolve/i);
    expect(() => resolvePermittedPaths({
      projectRoot: root,
      permittedPaths: ["escaped"],
      wholeRepository: false
    })).toThrow(/project scope/i);
    expect(() => buildRoleContext({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      role: "architect",
      manifest: {
        entries: [{ kind: "file", path: "src/escaped/secret.txt", roles: ["architect"] }],
        priorDecisions: []
      }
    })).toThrow(/project scope/i);
    expect(() => normalizeResponseFiles({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      files: ["src/escaped/secret.txt"]
    })).toThrow(/project scope/i);
  });

  it("validates every manifest entry before role filtering", () => {
    const { root } = fixture();
    expect(() => buildRoleContext({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      role: "architect",
      manifest: {
        entries: [{ kind: "file", path: "../secret.txt", roles: ["visionary"] }],
        priorDecisions: []
      }
    })).toThrow(/project scope/i);

    expect(() => buildRoleContext({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      role: "architect",
      manifest: {
        entries: [{ kind: "file", path: "README.md", roles: ["architect"] }],
        priorDecisions: []
      }
    })).toThrow(/permitted path/i);
  });

  it("requires an explicit whole-repository flag and root permission for root scope", () => {
    const { root } = fixture();
    const manifest = {
      entries: [{ kind: "repository" as const, path: ".", roles: ["architect" as const] }],
      priorDecisions: []
    };

    expect(() => buildRoleContext({
      projectRoot: root,
      permittedPaths: ["."],
      wholeRepository: false,
      role: "architect",
      manifest
    })).toThrow(/whole-repository/i);

    expect(() => buildRoleContext({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: true,
      role: "architect",
      manifest
    })).toThrow(/whole-repository/i);

    expect(buildRoleContext({
      projectRoot: root,
      permittedPaths: ["."],
      wholeRepository: true,
      role: "architect",
      manifest
    })).toEqual({
      wholeRepository: true,
      entries: [{ kind: "repository", path: "." }],
      priorDecisions: []
    });
  });

  it("normalizes provider-reported existing files and rejects scope expansion", () => {
    const { root } = fixture();
    expect(normalizeResponseFiles({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      files: ["src/index.ts", resolve(root, "src", "verified.ts")]
    })).toEqual(["src/index.ts", "src/verified.ts"]);

    expect(() => normalizeResponseFiles({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      files: ["../secret.txt"]
    })).toThrow(/project scope/i);
  });

  it("permits deleted in-scope response files only through a real in-scope ancestor", () => {
    const { root, outside } = fixture();
    symlinkSync(outside, join(root, "src", "escaped"), "junction");

    expect(normalizeResponseFiles({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      files: ["src/deleted.ts"]
    })).toEqual(["src/deleted.ts"]);

    expect(() => normalizeResponseFiles({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      files: ["README-deleted.md"]
    })).toThrow(/permitted path/i);
    expect(() => normalizeResponseFiles({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      files: ["src/escaped/deleted.ts"]
    })).toThrow(/project scope/i);
    expect(() => normalizeResponseFiles({
      projectRoot: root,
      permittedPaths: ["src"],
      wholeRepository: false,
      files: ["src/../deleted.ts"]
    })).toThrow(/project scope/i);
  });
});
