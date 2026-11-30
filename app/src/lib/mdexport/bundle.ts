import JSZip from "jszip";
import type { Project } from "../../types";
import { base64FromText } from "../base64";
import { isDesktop, readAsset } from "../backend";
import { safeName } from "../filename";
import { serializeProjectMarkdown } from "./serialize";

export interface MarkdownBundle {
  base64: string;
  fileName: string;
  mode: "md" | "zip";
}

export async function buildMarkdownBundle(
  project: Project,
  projectPath: string,
): Promise<MarkdownBundle> {
  const { markdown, imageSources } = serializeProjectMarkdown(project);
  if (imageSources.length === 0) {
    return {
      base64: base64FromText(markdown),
      fileName: `${safeName(project.name)}.md`,
      mode: "md",
    };
  }
  if (!isDesktop) {
    throw new Error("含图片的 Markdown 导出仅在桌面应用中可用");
  }
  const zip = new JSZip();
  zip.file("deck.md", markdown);
  for (const source of imageSources) {
    let asset;
    try {
      asset = await readAsset(projectPath, source);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`读取图片 ${source} 失败。${message}`);
    }
    zip.file(`images/${source}`, asset.base64, { base64: true });
  }
  const base64 = await zip.generateAsync({
    type: "base64",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return {
    base64,
    fileName: `${safeName(project.name)}-Markdown.zip`,
    mode: "zip",
  };
}
