"use client";

import type { MDXProps } from "mdx/types";
import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";

type Mdx = ComponentType<MDXProps>;

/** Picks an article by the page's language. As shared/LocalizedMdx, but it
 *  hands the article its props, so the article page's `components` reach it. */
function localizedMdx(English: Mdx, Arabic: Mdx): Mdx {
  return function LocalizedMdx(props) {
    const { i18n } = useTranslation();
    const Article =
      i18n.resolvedLanguage?.split("-")[0] === "ar" ? Arabic : English;
    return <Article {...props} />;
  };
}

import AppGettingStartedEn from "./pages/app/getting-started.mdx";
import AppHeadlessHostEn from "./pages/app/headless-host.mdx";
import AppMarkdownEn from "./pages/app/markdown.mdx";
import AppSelfHostingEn from "./pages/app/self-hosting.mdx";
import AppSupportEn from "./pages/app/support.mdx";
import AppSyncRelayEn from "./pages/app/sync-relay.mdx";
import EditorCollaborationEn from "./pages/editor/collaboration.mdx";
import EditorConceptsEn from "./pages/editor/concepts.mdx";
import EditorCustomNodesEn from "./pages/editor/custom-nodes.mdx";
import EditorFirstEditorEn from "./pages/editor/first-editor.mdx";
import EditorInstallEn from "./pages/editor/install.mdx";
import EditorQuickstartEn from "./pages/editor/quickstart.mdx";
import EditorReferenceEn from "./pages/editor/reference.mdx";
import EditorThemingEn from "./pages/editor/theming.mdx";

import AppGettingStartedAr from "./pages/ar/app/getting-started.mdx";
import AppHeadlessHostAr from "./pages/ar/app/headless-host.mdx";
import AppMarkdownAr from "./pages/ar/app/markdown.mdx";
import AppSelfHostingAr from "./pages/ar/app/self-hosting.mdx";
import AppSupportAr from "./pages/ar/app/support.mdx";
import AppSyncRelayAr from "./pages/ar/app/sync-relay.mdx";

export const AppGettingStarted = localizedMdx(
  AppGettingStartedEn,
  AppGettingStartedAr,
);
export const AppHeadlessHost = localizedMdx(
  AppHeadlessHostEn,
  AppHeadlessHostAr,
);
export const AppMarkdown = localizedMdx(AppMarkdownEn, AppMarkdownAr);
export const AppSelfHosting = localizedMdx(AppSelfHostingEn, AppSelfHostingAr);
export const AppSupport = localizedMdx(AppSupportEn, AppSupportAr);
export const AppSyncRelay = localizedMdx(AppSyncRelayEn, AppSyncRelayAr);
/* The editor SDK articles are English-only for now: their Arabic translations
 * were pulled, so they render the same article in every locale. */
export const EditorCollaboration = EditorCollaborationEn;
export const EditorConcepts = EditorConceptsEn;
export const EditorCustomNodes = EditorCustomNodesEn;
export const EditorFirstEditor = EditorFirstEditorEn;
export const EditorInstall = EditorInstallEn;
export const EditorQuickstart = EditorQuickstartEn;
export const EditorReference = EditorReferenceEn;
export const EditorTheming = EditorThemingEn;
