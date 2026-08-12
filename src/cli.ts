#!/usr/bin/env node
import { Command } from "commander";
import packageJson from "../package.json" with { type: "json" };

const program = new Command()
  .name("three-aimigos")
  .description("Configure and run The Three AIMigos")
  .version(packageJson.version);

await program.parseAsync(process.argv);
