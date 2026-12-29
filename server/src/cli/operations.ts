import type { Amartrack } from './sdk.js';

const operations = {
  newSession: ['options:object?'],
  loadTemplate: ['template:string', 'options:object?'],
  updateSession: ['patch:object'],
  addTrack: ['track:object'],
  updateTrack: ['trackId:string', 'patch:object'],
  deleteTrack: ['trackId:string', 'actor:string?'],
  addMidiClip: ['trackId:string', 'clip:object'],
  addAudioClip: ['trackId:string', 'clip:object'],
  updateClip: ['clipId:string', 'patch:object'],
  splitClip: ['clipId:string', 'splitBeat:number', 'actor:string?'],
  duplicateClip: ['clipId:string', 'targetStartBeat:number?', 'actor:string?'],
  deleteClip: ['clipId:string', 'actor:string?'],
  addNotes: ['clipId:string', 'notes:objects', 'actor:string?'],
  replaceClipNotes: ['clipId:string', 'notes:objects', 'actor:string?'],
  updateNote: ['clipId:string', 'noteId:string', 'patch:object'],
  deleteNotes: ['clipId:string', 'noteIds:strings', 'actor:string?'],
  quantizeClip: ['clipId:string', 'gridBeats:number?', 'strength:number?', 'actor:string?'],
  humanizeClip: ['clipId:string', 'timingBeats:number?', 'velocityRange:number?', 'actor:string?'],
  transposeClip: ['clipId:string', 'semitones:number', 'actor:string?'],
  addPlugin: ['trackId:string', 'type:string', 'actor:string?'],
  updatePlugin: ['trackId:string', 'pluginId:string', 'patch:object'],
  removePlugin: ['trackId:string', 'pluginId:string', 'actor:string?'],
  addMarker: ['name:string', 'beat:number', 'color:string?', 'actor:string?'],
  addSend: ['trackId:string', 'busTrackId:string', 'options:object?', 'actor:string?'],
  getAutomation: ['trackId:string'],
  setAutomation: ['trackId:string', 'lane:object', 'actor:string?'],
  bounce: ['options:object?', 'actor:string?'],
  collectProject: ['options:object?'],
  deleteMarker: ['markerId:string', 'actor:string?'],
  abortTransaction: ['options:object?'],
  undo: [],
  redo: [],
} satisfies Partial<Record<keyof Amartrack, string[]>>;

function isObject(value: unknown) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const matchesType: Record<string, (value: unknown) => boolean> = {
  string: value => typeof value === 'string' && value.length > 0,
  number: value => typeof value === 'number' && Number.isFinite(value),
  object: isObject,
  objects: value => Array.isArray(value) && value.every(isObject),
  strings: value => Array.isArray(value) && value.every(item => typeof item === 'string' && item.length > 0),
};

export function listOperations(schemas?: Record<string, unknown>) {
  return Object.entries(operations).map(([name, arguments_]) => ({
    name,
    arguments: arguments_,
    ...(schemas?.[name] ? { fields: schemas[name] } : {}),
  }));
}

export function callOperation(studio: Amartrack, name: string, args: unknown, { force = false } = {}) {
  if (!Object.hasOwn(operations, name)) throw new Error(`Unknown operation: ${name}. Use operations to list supported names.`);
  const operationName = name as keyof typeof operations;
  const signature = operations[operationName];
  if (!Array.isArray(args) || args.length > signature.length) {
    throw new Error(`Expected positional arguments as a JSON array for ${name}(${signature.join(', ')})`);
  }
  const values = args.slice();
  for (const [index, parameter] of signature.entries()) {
    const [argumentName, type] = parameter.split(':');
    const optional = type.endsWith('?');
    if (optional && values[index] == null) {
      if (index < values.length) values[index] = undefined;
      continue;
    }
    if (!matchesType[optional ? type.slice(0, -1) : type](values[index])) {
      throw new Error(`Invalid ${argumentName} for ${name}: expected ${type}`);
    }
  }
  if (operationName === 'newSession' && values[0] === undefined) values[0] = {};
  if (force) {
    if (operationName === 'newSession') values[0] = { ...(values[0] as object), force: true };
    else if (operationName === 'loadTemplate') values[1] = { ...(values[1] as object | undefined), force: true };
    else throw new Error(`--force only applies to newSession, loadTemplate and load`);
  }
  return Reflect.apply(studio[operationName], studio, values) as Promise<unknown>;
}
