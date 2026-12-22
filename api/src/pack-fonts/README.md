# Hearing pack fonts

The PDF uses these SIL Open Font License fonts. It embeds subsets for the primary faces and full fallback faces where subset embedding loses glyphs in some PDF readers. The source files and each font's licence are in the corresponding Google Fonts directory.

- [Atkinson Hyperlegible Next](https://github.com/google/fonts/tree/main/ofl/atkinsonhyperlegiblenext), instantiated at weights 400, 640 and 800 for body, strong and brand text.
- [Source Serif 4](https://github.com/google/fonts/tree/main/ofl/sourceserif4), instantiated at weight 600 and optical size 18 for headings.
- Noto Sans script fallbacks at weight 400 using the default values for any other axes. [Noto Sans](https://github.com/google/fonts/tree/main/ofl/notosans), [Arabic](https://github.com/google/fonts/tree/main/ofl/notosansarabic), [Devanagari](https://github.com/google/fonts/tree/main/ofl/notosansdevanagari), [Hebrew](https://github.com/google/fonts/tree/main/ofl/notosanshebrew), [Korean](https://github.com/google/fonts/tree/main/ofl/notosanskr) and [Simplified Chinese](https://github.com/google/fonts/tree/main/ofl/notosanssc).

The static TrueType files were made using FontTools `instantiateVariableFont` and compressed with `gzip -n -9`. The Lambda bundle includes the compressed files, which the PDF code loads locally. The runtime makes no font requests over the network.
