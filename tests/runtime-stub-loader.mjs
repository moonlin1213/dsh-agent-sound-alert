const modules = new Map([
  [
    '@deepseek-ai/schemastery',
    `class Schema {
      default() { return this; }
      min() { return this; }
      max() { return this; }
    }
    const schema = {
      object() { return new Schema(); },
      boolean() { return new Schema(); },
      string() { return new Schema(); },
      natural() { return new Schema(); },
      number() { return new Schema(); },
    };
    export default schema;`,
  ],
  ['@deepseek-ai/dsh-settings', 'export const settingsNamespace = (namespace) => namespace;'],
  ['@deepseek-ai/dsh-tools', 'export const defineTool = (tool) => tool;'],
]);

export async function resolve(specifier, context, nextResolve) {
  const source = modules.get(specifier);
  if (source === undefined) return nextResolve(specifier, context);
  return {
    url: `data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`,
    shortCircuit: true,
  };
}
