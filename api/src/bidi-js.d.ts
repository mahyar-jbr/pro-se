declare module "bidi-js" {
  type Embedding = { levels: Uint8Array };
  export default function bidiFactory(): {
    getEmbeddingLevels(text: string): Embedding;
    getReorderedIndices(text: string, embedding: Embedding): number[];
  };
}
