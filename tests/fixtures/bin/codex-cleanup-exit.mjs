/* global process */

const completedTurn = [
  JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "OK" } }),
  JSON.stringify({ type: "turn.completed", usage: {} })
].join("\n");

process.stdout.write(completedTurn, () => {
  process.exitCode = 1;
});
