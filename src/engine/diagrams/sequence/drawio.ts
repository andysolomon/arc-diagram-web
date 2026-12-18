import { actorTreatment, type ResolvedTheme } from "../../themes.ts";
import type { SequenceDiagramModel } from "./model.ts";
import type { SequenceLayout } from "./layout.ts";

const escapeXmlAttr = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const toHexForDrawio = (color: string, fallback: string): string => {
  if (color.startsWith("#")) return color;
  const match = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(color);
  if (match === null) return fallback;
  const r = Math.max(0, Math.min(255, Math.round(Number(match[1]))));
  const g = Math.max(0, Math.min(255, Math.round(Number(match[2]))));
  const b = Math.max(0, Math.min(255, Math.round(Number(match[3]))));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
};

/**
 * Generates an editable draw.io `<mxfile>` XML document representing the exact sequence diagram
 * geometry and theme palette so the `.drawio.svg` can be opened and edited in draw.io / diagrams.net.
 */
export const buildSequenceMxFile = (
  model: SequenceDiagramModel,
  layout: SequenceLayout,
  theme: ResolvedTheme,
): string => {
  const t = theme.tokens;
  const cells: Array<string> = [];
  let nextId = 2;
  const allocId = (): string => String(nextId++);

  // 1. Participant boxes
  for (const box of layout.boxes) {
    const id = allocId();
    const style = `rounded=1;arcSize=8;whiteSpace=wrap;html=1;verticalAlign=top;align=left;spacingLeft=10;spacingTop=6;fillColor=${t.paper2};strokeColor=${t.ruleSolid};fontColor=${t.soft};fontSize=9;fontFamily=Geist Mono;`;
    cells.push(
      `<mxCell id="${id}" value="${escapeXmlAttr(box.label.toUpperCase())}" style="${style}" vertex="1" parent="1">` +
        `<mxGeometry x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // 2. Lifelines
  for (const pos of layout.actors) {
    const id = allocId();
    const stroke = toHexForDrawio(t.ruleSolid, t.muted);
    const style = `endArrow=none;dashed=1;dashPattern=3 3;html=1;strokeColor=${stroke};strokeWidth=1;`;
    cells.push(
      `<mxCell id="${id}" value="" style="${style}" edge="1" parent="1">` +
        `<mxGeometry relative="1" as="geometry">` +
        `<mxPoint x="${pos.cx}" y="${layout.lifelineTopY}" as="sourcePoint"/>` +
        `<mxPoint x="${pos.cx}" y="${layout.lifelineBottomY}" as="targetPoint"/>` +
        `</mxGeometry>` +
        `</mxCell>`,
    );
  }

  // 3. Combined fragments
  for (const frag of layout.fragments) {
    const frameId = allocId();
    const stroke = toHexForDrawio(t.ruleSolid, t.muted);
    const frameStyle = `rounded=1;arcSize=4;whiteSpace=wrap;html=1;fillColor=none;strokeColor=${stroke};strokeWidth=1;`;
    cells.push(
      `<mxCell id="${frameId}" value="" style="${frameStyle}" vertex="1" parent="1">` +
        `<mxGeometry x="${frag.x}" y="${frag.y}" width="${frag.width}" height="${frag.height}" as="geometry"/>` +
        `</mxCell>`,
    );

    const tabId = allocId();
    const tabStyle = `rounded=1;arcSize=4;whiteSpace=wrap;html=1;fillColor=${t.paper};strokeColor=${stroke};fontColor=${t.muted};fontSize=8;fontFamily=Geist Mono;fontStyle=1;`;
    cells.push(
      `<mxCell id="${tabId}" value="${escapeXmlAttr(frag.operatorLabel)}" style="${tabStyle}" vertex="1" parent="1">` +
        `<mxGeometry x="${frag.x}" y="${frag.y}" width="${frag.tabWidth}" height="16" as="geometry"/>` +
        `</mxCell>`,
    );

    if (frag.firstGuardText.length > 0) {
      const guardId = allocId();
      const guardStyle = `text;html=1;align=left;verticalAlign=middle;fillColor=none;strokeColor=none;fontColor=${t.muted};fontSize=9;fontFamily=Geist Mono;`;
      cells.push(
        `<mxCell id="${guardId}" value="${escapeXmlAttr(frag.firstGuardText)}" style="${guardStyle}" vertex="1" parent="1">` +
          `<mxGeometry x="${frag.x + 12}" y="${frag.firstGuardY - 12}" width="${frag.width - 24}" height="16" as="geometry"/>` +
          `</mxCell>`,
      );
    }

    for (const div of frag.dividers) {
      const divId = allocId();
      const divStyle = `endArrow=none;dashed=1;dashPattern=4 3;html=1;strokeColor=${stroke};strokeWidth=1;`;
      cells.push(
        `<mxCell id="${divId}" value="" style="${divStyle}" edge="1" parent="1">` +
          `<mxGeometry relative="1" as="geometry">` +
          `<mxPoint x="${frag.x + 8}" y="${div.y}" as="sourcePoint"/>` +
          `<mxPoint x="${frag.x + frag.width - 8}" y="${div.y}" as="targetPoint"/>` +
          `</mxGeometry>` +
          `</mxCell>`,
      );
      const guardId = allocId();
      const guardStyle = `text;html=1;align=left;verticalAlign=middle;fillColor=none;strokeColor=none;fontColor=${t.muted};fontSize=9;fontFamily=Geist Mono;`;
      cells.push(
        `<mxCell id="${guardId}" value="${escapeXmlAttr(div.guardText)}" style="${guardStyle}" vertex="1" parent="1">` +
          `<mxGeometry x="${frag.x + 12}" y="${div.guardY - 12}" width="${frag.width - 24}" height="16" as="geometry"/>` +
          `</mxCell>`,
      );
    }
  }

  // 4. Activation bars
  for (const act of layout.activations) {
    const id = allocId();
    const style = `rounded=0;whiteSpace=wrap;html=1;fillColor=${t.paper2};strokeColor=${t.muted};strokeWidth=0.8;`;
    cells.push(
      `<mxCell id="${id}" value="" style="${style}" vertex="1" parent="1">` +
        `<mxGeometry x="${act.x}" y="${act.y}" width="${act.width}" height="${act.height}" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // 5. Actor boxes
  for (const pos of layout.actors) {
    const id = allocId();
    const treatment = actorTreatment(theme, pos.actor.role);
    const fillHex = toHexForDrawio(treatment.fill, t.paper2);
    const strokeHex = toHexForDrawio(treatment.stroke, t.ink);
    const dashed = treatment.strokeDasharray !== undefined ? "dashed=1;dashPattern=4 3;" : "";
    const labelHtml =
      pos.actor.sublabel !== undefined
        ? `<b>${escapeXmlAttr(pos.actor.label)}</b><br/><span style="font-size:9px;color:${t.muted}">${escapeXmlAttr(pos.actor.sublabel)}</span>`
        : `<b>${escapeXmlAttr(pos.actor.label)}</b>`;
    const style = `rounded=1;arcSize=12;whiteSpace=wrap;html=1;fillColor=${fillHex};strokeColor=${strokeHex};${dashed}fontColor=${t.ink};fontSize=12;fontFamily=Geist;`;
    cells.push(
      `<mxCell id="${id}" value="${escapeXmlAttr(labelHtml)}" style="${style}" vertex="1" parent="1">` +
        `<mxGeometry x="${pos.x}" y="${pos.y}" width="${pos.width}" height="${pos.height}" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // 6. Messages
  for (const msg of layout.messages) {
    const id = allocId();
    const strokeColor =
      msg.styleKind === "focal"
        ? t.accent
        : msg.styleKind === "link"
          ? t.link
          : t.muted;
    const endArrow =
      msg.headEnd === "open"
        ? "open"
        : msg.headEnd === "cross"
          ? "cross"
          : msg.headEnd === "none"
            ? "none"
            : "block";
    const startArrow = msg.headStart === "filled" ? "block" : "none";
    const dashed = msg.dashed ? "dashed=1;dashPattern=5 4;" : "";
    const strokeWidth = msg.styleKind === "focal" ? "1.4" : "1.2";
    const style = `html=1;endArrow=${endArrow};endFill=${msg.headEnd === "filled" ? "1" : "0"};startArrow=${startArrow};startFill=${msg.headStart === "filled" ? "1" : "0"};${dashed}strokeColor=${strokeColor};strokeWidth=${strokeWidth};fontColor=${strokeColor};fontSize=9;fontFamily=Geist Mono;labelBackgroundColor=${t.paper};`;

    if (msg.isSelf) {
      const xRight = msg.x1 + msg.selfLoopWidth;
      const yBottom = msg.y + msg.selfLoopHeight;
      cells.push(
        `<mxCell id="${id}" value="${escapeXmlAttr(msg.displayText)}" style="${style}" edge="1" parent="1">` +
          `<mxGeometry relative="1" as="geometry">` +
          `<mxPoint x="${msg.x1}" y="${msg.y}" as="sourcePoint"/>` +
          `<mxPoint x="${msg.x2}" y="${yBottom}" as="targetPoint"/>` +
          `<Array as="points">` +
          `<mxPoint x="${xRight}" y="${msg.y}"/>` +
          `<mxPoint x="${xRight}" y="${yBottom}"/>` +
          `</Array>` +
          `</mxGeometry>` +
          `</mxCell>`,
      );
    } else {
      cells.push(
        `<mxCell id="${id}" value="${escapeXmlAttr(msg.displayText)}" style="${style}" edge="1" parent="1">` +
          `<mxGeometry relative="1" as="geometry">` +
          `<mxPoint x="${msg.x1}" y="${msg.y}" as="sourcePoint"/>` +
          `<mxPoint x="${msg.x2}" y="${msg.y}" as="targetPoint"/>` +
          `</mxGeometry>` +
          `</mxCell>`,
      );
    }
  }

  // 7. Notes
  for (const note of layout.notes) {
    const id = allocId();
    const style = `rounded=1;arcSize=8;whiteSpace=wrap;html=1;fillColor=${t.paper2};strokeColor=${t.ruleSolid};fontColor=${t.ink};fontSize=10;fontFamily=Geist;`;
    cells.push(
      `<mxCell id="${id}" value="${escapeXmlAttr(note.lines.join("<br/>"))}" style="${style}" vertex="1" parent="1">` +
        `<mxGeometry x="${note.x}" y="${note.y}" width="${note.width}" height="${note.height}" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  return (
    `<mxfile host="arc-diagram" agent="arc-diagram/0.1.0" version="24.0.0">` +
    `<diagram name="${escapeXmlAttr(model.title)}" id="arc-sequence-1">` +
    `<mxGraphModel dx="0" dy="0" grid="1" gridSize="4" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${layout.width}" pageHeight="${layout.height}" background="${t.paper}">` +
    `<root>` +
    `<mxCell id="0"/>` +
    `<mxCell id="1" parent="0"/>` +
    cells.join("") +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`
  );
};
