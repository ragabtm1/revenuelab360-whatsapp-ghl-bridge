// Plain-text DSL for embedding WhatsApp interactive button/list messages inside
// an ordinary text field — the same trick used by the reference product's
// companion tool at builder.messagesync.ai ("WhatsApp Message Builder").
//
// GHL's custom Workflow Action ("Send WhatsApp Message", see routes.ts) only
// exposes a plain-text `message` field — there's no structured way for a
// workflow to configure buttons or a list picker. messagesync.ai solves this
// by having a separate visual builder generate a compact, prefixed string
// (`#btn|...` / `#list|...`) that gets pasted into whatever plain-text
// message field the platform exposes, then decoded back into a real
// interactive message before sending. This module implements the decode side
// of that same format so operators can paste one of these strings into the
// GHL workflow action's message field.
//
// Format (reverse-engineered by exercising the live builder):
//   #btn|<title>|<subtitle-or-undefined>|<mediaSeg>|<buttonSeg>|<buttonSeg>...
//     mediaSeg   := "undefined" | "<image|video|document>*<url>"
//     buttonSeg  := "<type>*<text>*<param>"
//       type "quick_reply" -> param is the button's reply id
//       type "cta_url"     -> param is the URL
//       type "cta_call"    -> param is the phone number
//       type "cta_copy"    -> param is the text/code to copy
//   #list|<title-or-undefined>|<description>|<footer-or-undefined>|<buttonText-or-undefined>|<entries>
//     entries := "<section>*<itemTitle>*<itemDescription-or-undefined>*<itemId>" joined by "/"
//       (consecutive entries sharing the same section name are grouped into one section)
//
// The button "type" tokens map directly to WhatsApp's own native-flow button
// names (quick_reply/cta_url/cta_call/cta_copy) — messagesync didn't invent
// these, they're WhatsApp's internal vocabulary for interactive buttons.

import { proto, prepareWAMessageMedia, type WAMediaUploadFunction } from "@whiskeysockets/baileys";

const UNSET = "undefined";

function undef(value: string | undefined): string | undefined {
  return value === undefined || value === UNSET ? undefined : value;
}

/** Splits `str` into exactly `count` fields on `*`, letting the last field keep any remaining `*` characters. */
function splitFields(str: string, count: number): string[] {
  const fields: string[] = [];
  let rest = str;
  for (let i = 0; i < count - 1; i++) {
    const idx = rest.indexOf("*");
    if (idx === -1) {
      fields.push(rest);
      rest = "";
    } else {
      fields.push(rest.slice(0, idx));
      rest = rest.slice(idx + 1);
    }
  }
  fields.push(rest);
  return fields;
}

export function isInteractiveMessageString(raw: string): boolean {
  return raw.startsWith("#btn|") || raw.startsWith("#list|");
}

type MediaSpec = { type: "image" | "video" | "document"; url: string };

function parseMediaSegment(segment: string | undefined): MediaSpec | undefined {
  if (!segment || segment === UNSET) return undefined;
  const [type, url] = splitFields(segment, 2);
  if (type !== "image" && type !== "video" && type !== "document") return undefined;
  if (!url) return undefined;
  return { type, url };
}

async function buildHeaderMedia(media: MediaSpec, upload: WAMediaUploadFunction) {
  if (media.type === "image") {
    const { imageMessage } = await prepareWAMessageMedia({ image: { url: media.url } }, { upload });
    return { imageMessage };
  }
  if (media.type === "video") {
    const { videoMessage } = await prepareWAMessageMedia({ video: { url: media.url } }, { upload });
    return { videoMessage };
  }
  const fileName = media.url.split("/").pop() || "file";
  const { documentMessage } = await prepareWAMessageMedia(
    { document: { url: media.url }, mimetype: "application/octet-stream", fileName },
    { upload }
  );
  return { documentMessage };
}

function buildNativeFlowButton(
  type: string,
  text: string,
  param: string
): proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton {
  switch (type) {
    case "cta_url":
      return { name: "cta_url", buttonParamsJson: JSON.stringify({ display_text: text, url: param }) };
    case "cta_call":
      return {
        name: "cta_call",
        buttonParamsJson: JSON.stringify({ display_text: text, id: param, phone_number: param }),
      };
    case "cta_copy":
      return {
        name: "cta_copy",
        buttonParamsJson: JSON.stringify({ display_text: text, id: param, copy_code: param }),
      };
    case "quick_reply":
    default:
      return { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: text, id: param }) };
  }
}

async function buildButtonMessageContent(raw: string, upload: WAMediaUploadFunction): Promise<proto.IMessage> {
  const parts = raw.split("|");
  const title = parts[1] ?? "";
  const subtitle = undef(parts[2]);
  const media = parseMediaSegment(parts[3]);
  const buttonSegments = parts.slice(4).filter(Boolean);

  const headerMedia = media ? await buildHeaderMedia(media, upload) : undefined;
  const buttons = buttonSegments.map((seg) => {
    const [type, text, param] = splitFields(seg, 3);
    return buildNativeFlowButton(type, text, param);
  });

  return {
    interactiveMessage: proto.Message.InteractiveMessage.create({
      header: headerMedia
        ? proto.Message.InteractiveMessage.Header.create({ hasMediaAttachment: true, ...headerMedia })
        : undefined,
      body: proto.Message.InteractiveMessage.Body.create({ text: title }),
      footer: subtitle ? proto.Message.InteractiveMessage.Footer.create({ text: subtitle }) : undefined,
      nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({ buttons }),
    }),
  };
}

function buildListMessageContent(raw: string): proto.IMessage {
  const parts = raw.split("|");
  const title = undef(parts[1]);
  const description = parts[2] ?? "";
  const footerText = undef(parts[3]);
  const buttonText = undef(parts[4]) ?? "View Options";
  const entries = (parts[5] ?? "").split("/").filter(Boolean);

  const sectionOrder: string[] = [];
  const rowsBySection = new Map<string, proto.Message.ListMessage.IRow[]>();
  for (const entry of entries) {
    const [sectionName, itemTitle, itemDescription, itemId] = splitFields(entry, 4);
    if (!rowsBySection.has(sectionName)) {
      rowsBySection.set(sectionName, []);
      sectionOrder.push(sectionName);
    }
    rowsBySection.get(sectionName)!.push({
      title: itemTitle,
      description: undef(itemDescription),
      rowId: itemId,
    });
  }

  const sections = sectionOrder.map((name) => ({ title: name, rows: rowsBySection.get(name)! }));

  return {
    listMessage: proto.Message.ListMessage.create({
      title,
      description,
      footerText,
      buttonText,
      listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
      sections,
    }),
  };
}

/** Decodes a `#btn|...` / `#list|...` string into Baileys message content. Returns null for plain text. */
export async function buildInteractiveMessageContent(
  raw: string,
  upload: WAMediaUploadFunction
): Promise<proto.IMessage | null> {
  if (raw.startsWith("#btn|")) return buildButtonMessageContent(raw, upload);
  if (raw.startsWith("#list|")) return buildListMessageContent(raw);
  return null;
}
