import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  buildRoleContext,
  normalizeResponseFiles,
  resolvePermittedPaths
} from "../../src/orchestration/context.js";

const root = resolve("context-fixture-project");

describe("workflow context scope", () => {
  it("normalizes in-root paths and minimizes an explicit manifest by role", () => {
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
    resolve(root, "..", "outside.ts")
  ])("rejects traversal or absolute escape %s", (candidate) => {
    expect(() => resolvePermittedPaths({
      projectRoot: root,
      permittedPaths: [candidate],
      wholeRepository: false
    })).toThrow(/project scope/i);
  });

  it("validates every manifest entry before role filtering", () => {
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

  it("requires an explicit whole-repository flag for root scope", () => {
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

  it("normalizes provider-reported files and rejects scope expansion", () => {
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
});
