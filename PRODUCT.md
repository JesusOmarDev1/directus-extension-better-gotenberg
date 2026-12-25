# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two groups, equally primary:

- Administrators and developers who build templates and themes and check the result.
- Non-technical staff who work with records in Directus and preview or download their PDF, on desktop and on phones.

## Product Purpose

A Directus extension that turns collection records into PDFs through Gotenberg, from inside Directus Studio.

## Positioning

Safe by design: download-only, it respects the caller's Directus permissions and refuses remote references and scripts in documents.

## Operating Context

Runs inside Directus 12 Studio: a preview and download action on an item, a collection sidebar layout for merged PDF and ZIP downloads, and a collection setting that assigns the template.

## Capabilities and Constraints

- No code path writes to Directus Files or Folders; there is no Flow operation.
- A template may add a watermark and name a record field whose value is the PDF's password.
- PDF Studio owns the document shell; a template supplies body markup only.
- Conversion needs a Gotenberg instance.
- Interface strings live in the i18n catalog (en-US, es-MX).

## Accessibility & Inclusion

Follow accessibility good practices (contrast, keyboard, screen readers, touch targets). No formal conformance standard is a requirement.
