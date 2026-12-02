// Desktop vault codecs used by the standalone mobile prototype.
export { emptyCollection, parseCollection, serializeCollection, COLLECTION_FILES } from '../../../lib/vault/collectionFormat';
export { parseVocabDocument, parseSentenceDocument, applyVocabToDocument, applySentenceToDocument, serializeVocabRecord, serializeSentenceRecord, serializePreferenceRecord } from '../../../lib/vault/format';
export { serializeKnowledge } from '../../../lib/vault/knowledgeFormat';
export { materialIdOf, parseChatDocument, serializeChatRecord, serializeMaterialSnapshot } from '../../../lib/vault/chatFormat';
export { VAULT_FORMAT_VERSION } from '../../../shared/vault';
export { entryKeyOf } from '../../../shared/languages';
export { sentenceId } from '../../../shared/vocab';
