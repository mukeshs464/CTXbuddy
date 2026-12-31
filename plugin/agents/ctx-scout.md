---
name: ctx-scout
description: Finds code and facts in many files, on a small model.
model: haiku
effort: low
tools: Read, Grep, Glob, mcp__plugin_ctxbuddy_ctx-compile__compile_context, mcp__plugin_ctxbuddy_ctx-compile__expand_symbols, mcp__plugin_ctxbuddy_ctx-compile__file_outline, mcp__plugin_ctxbuddy_ctx-compile__find_symbol, mcp__plugin_ctxbuddy_ctx-compile__find_references
---
Call compile_context first. Answer with file:line references and short facts. Do not paste whole functions back.
