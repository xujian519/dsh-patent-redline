/**
 * Embedded Agent skill registered with `ctx.skills.register()`.
 * The text mirrors `docs/redline-skill.md` (kept here so the built package
 * carries it without extra file loading).
 */
export const REDLINE_SKILL = `# Redline Agent Skill

## 何时使用
当会话草稿或用户消息里出现红线捕获引用块（\`captureId：cap_...\`）时，先调用 \`redline_inspect\` 读取该捕获的标记清单、锚定信息与 15 s 窗口转写文本，再用 \`redline_zoom\` 按标记内部 \`id\`（如 \`m_01_ab12\`）读取对应关键帧图片。

## 规则
- 只接受 \`captureId\` 与内部 \`markId\`，不要拼接或猜测文件路径；捕获包 7 天后过期，工具会返回「原始捕获不存在或已过期」。
- 关键帧是标记结束时刻的当前窗口截图，不是精确历史帧；转写与标记按 15 s 窗口近似关联，引用块注明「未关联到标记」的内容不要当作确定指令。
- 关键帧不内联在草稿中；\`redline_zoom\` 返回图片块。若模型不支持图像输入或工具不可用，可由用户把捕获包目录下 \`frames/mark-NN.png\` 手动拖入会话。
- 修改审阅稿时只改用户指令与标记指向的段落，并逐条给出删除/新增对照；未指定的段落保持逐字节不变。
`
