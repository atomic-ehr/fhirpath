import type { ModelProvider, TypeInfo, TypeName } from './types';
import { translate, type FHIRSchema, type StructureDefinition } from '@atomic-ehr/fhirschema';
import { FHIRPathError, ErrorCodes } from './errors';

export type Resource = {
  url?: string;
  version?: string;
  id: string;
  resourceType: string;
  [key: string]: any;
};

export interface FHIRModelContext {
  // Path in the resource (e.g., "Patient.name.given")
  path: string;
  
  // FHIRSchema for the current type and its ancestors
  schemaHierarchy: FHIRSchema[];
  
  // For union types (choice types)
  isUnion?: boolean;
  choices?: Array<{
    type: TypeName;
    code: string;  // FHIR type code
    choiceName?: string;  // The actual element name (e.g., valueString)
    schema?: FHIRSchema;
  }>;
  
  // Reference to the source schema
  canonicalUrl?: string;
  version?: string;
}

/**
 * FHIR ModelProvider implementation
 * 
 * Note: This provider requires async initialization before use.
 * Call initialize() before using the synchronous methods.
 * 
 * For best performance, pre-load common types during initialization.
 */
export class FHIRModelProviderBase implements ModelProvider<FHIRModelContext> {
  private schemaCache: Map<string, FHIRSchema> = new Map();
  private hierarchyCache: Map<string, FHIRSchema[]> = new Map();
  private initialized = false;
  
  // Caches for discovered types
  private complexTypesCache?: string[];
  private primitiveTypesCache?: string[];
  private resourceTypesCache?: string[];
  
  // FHIR Primitives to FHIRPath types mapping
  private readonly typeMapping: Record<string, TypeName> = {
    'boolean': 'Boolean',
    'integer': 'Integer',
    'string': 'String',
    'decimal': 'Decimal',
    'uri': 'String',
    'url': 'String',
    'canonical': 'String',
    'base64Binary': 'String',
    'instant': 'DateTime',
    'date': 'Date',
    'dateTime': 'DateTime',
    'time': 'Time',
    'code': 'String',
    'oid': 'String',
    'id': 'String',
    'markdown': 'String',
    'unsignedInt': 'Integer',
    'positiveInt': 'Integer',
    'uuid': 'String',
    'xhtml': 'String',
    
    // FHIR Complex types that map to FHIRPath types
    'Quantity': 'Quantity',
    'SimpleQuantity': 'Quantity',
    'Money': 'Quantity',
    'Duration': 'Quantity',
    'Age': 'Quantity',
    'Distance': 'Quantity',
    'Count': 'Quantity'
  };
  
  constructor() {
    if (this.constructor === FHIRModelProviderBase) {
      throw new Error("FHIRModelProviderBase can't be instantiated directly.");
    }
  }

  async prepare(): Promise<void> {
    // Override this in your code
  }
  
  async initialize(): Promise<void> {
    if (this.initialized) return;
    
    try {
      await this.prepare();
      
      // Just discover type names for completions - schemas load lazily on demand
      await Promise.all([
        this.getResourceTypes(),
        this.getComplexTypes(),
        this.getPrimitiveTypes()
      ]);
      
      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize FHIRModelProvider:', error);
      // Mark as initialized even on failure to prevent repeated attempts
      // The provider will work in degraded mode (primitives only)
      this.initialized = true;
    }
  }
  
  async resolve(_typeName: string): Promise<Resource | null> {
    throw new FHIRPathError(ErrorCodes.MODEL_PROVIDER_REQUIRED, "Resolve not implemented.")
  }

  async search(_params: {kind: "primitive-type" | "complex-type" | "resource"}): Promise<Resource[]> {
    throw new FHIRPathError(ErrorCodes.MODEL_PROVIDER_REQUIRED, "Search not implemented.")
  }

  // Public method to get schema with automatic caching
  async getSchema(typeName: string): Promise<FHIRSchema | undefined> {
    // Check cache first
    if (this.schemaCache.has(typeName)) {
      return this.schemaCache.get(typeName);
    }
    
    try {
      const resource = await this.resolve(typeName);
      if (!resource || resource.resourceType !== 'StructureDefinition') {
        return undefined;
      }
      const structureDefinition = resource as unknown as StructureDefinition;
      
      // Convert to FHIRSchema
      const schema = translate(structureDefinition);
      this.schemaCache.set(typeName, schema);
      
      // Pre-cache the hierarchy
      await this.getSchemaHierarchyAsync(schema);
      
      return schema;
    } catch (error) {
      // Silently fail for unknown types - this is expected for non-FHIR types
      // like function names or property names that get speculatively checked
      return undefined;
    }
  }
  
  private async getSchemaHierarchyAsync(schema: FHIRSchema): Promise<FHIRSchema[]> {
    const cacheKey = schema.name || schema.url;
    
    // Check cache
    if (this.hierarchyCache.has(cacheKey)) {
      return this.hierarchyCache.get(cacheKey)!;
    }
    
    const hierarchy: FHIRSchema[] = [schema];
    let current = schema;
    // A registry may answer the name of a type with a schema derived from that type:
    // `base` then leads back to a schema already in the chain.
    const seen = new Set<string>([this.schemaIdentity(schema)]);
    
    // Walk up the inheritance chain
    // Include all base types including DomainResource, Resource, and Element
    while (current.base) {
      // Extract just the type name from the base URL if it's a full URL
      let baseTypeName = current.base;
      if (baseTypeName && baseTypeName.startsWith('http://')) {
        const parts = baseTypeName.split('/');
        baseTypeName = parts[parts.length - 1] || baseTypeName;
      }
      
      let baseSchema = await this.getSchema(baseTypeName);
      if (baseSchema && seen.has(this.schemaIdentity(baseSchema)) && baseTypeName !== current.base) {
        // The short name came back to the chain; the full url may name the real base
        baseSchema = await this.getSchema(current.base);
      }
      if (!baseSchema || seen.has(this.schemaIdentity(baseSchema))) break;
      
      seen.add(this.schemaIdentity(baseSchema));
      hierarchy.push(baseSchema);
      current = baseSchema;
    }
    
    this.hierarchyCache.set(cacheKey, hierarchy);
    return hierarchy;
  }
  
  private schemaIdentity(schema: FHIRSchema): string {
    return schema.url || schema.name;
  }

  private extractTypeName(url: string): string {
    // Extract type name from FHIR structure definition URL
    // e.g., "http://hl7.org/fhir/StructureDefinition/Element" -> "Element"
    const parts = url.split('/');
    return parts[parts.length - 1] || url;
  }
  
  private getSchemaHierarchyCached(schema: FHIRSchema): FHIRSchema[] {
    const cacheKey = schema.name || schema.url;
    const cached = this.hierarchyCache.get(cacheKey);
    if (cached) return cached;
    
    // If not cached, build the hierarchy synchronously from cached schemas
    const hierarchy: FHIRSchema[] = [schema];
    let current = schema;
    const seen = new Set<string>([this.schemaIdentity(schema)]);
    
    while (current.base) {
      const baseTypeName = this.extractTypeName(current.base);
      let baseSchema = this.schemaCache.get(baseTypeName);
      if (baseSchema && seen.has(this.schemaIdentity(baseSchema))) {
        baseSchema = this.schemaCache.get(current.base);
      }
      if (!baseSchema || seen.has(this.schemaIdentity(baseSchema))) break;
      
      seen.add(this.schemaIdentity(baseSchema));
      hierarchy.push(baseSchema);
      current = baseSchema;
    }
    
    // Cache for future use
    this.hierarchyCache.set(cacheKey, hierarchy);
    return hierarchy;
  }
  
  private mapToFHIRPathType(fhirType: string): TypeName {
    // If it's a mapped type (primitive or special types), use the mapping
    if (this.typeMapping[fhirType]) {
      return this.typeMapping[fhirType];
    }
    // Otherwise, keep the FHIR type name (for complex types like CodeableConcept)
    return fhirType as TypeName;
  }
  
  private isChoiceType(element: any): boolean {
    return element.type && Array.isArray(element.type) && element.type.length > 1;
  }
  
  private createUnionContext( element: any, path: string, parentSchema: FHIRSchema): FHIRModelContext {
    // Map choice names to their types
    const choices = element.choices.map((choiceName: string) => {
      // Get the actual element for this choice
      const choiceElement = parentSchema.elements?.[choiceName];
      const choiceType = choiceElement?.type || 'Any';
      
      return {
        type: this.mapToFHIRPathType(choiceType),
        code: choiceType,
        choiceName: choiceName
      };
    });
    
    return {
      path,
      schemaHierarchy: [],
      isUnion: true,
      choices,
      canonicalUrl: parentSchema.url,
      version: parentSchema.version
    };
  }
  
  // Async implementation with lazy loading
  async getType(typeName: string): Promise<TypeInfo<FHIRModelContext> | undefined> {
    // First check if this is a FHIRPath primitive type name
    const fhirpathPrimitives = ['Boolean', 'String', 'Integer', 'Decimal', 'Date', 'DateTime', 'Time', 'Any'];
    if (fhirpathPrimitives.includes(typeName)) {
      // Return the FHIRPath primitive type directly without trying to load a schema
      return {
        type: typeName as TypeName,
        namespace: 'FHIR',
        name: typeName,
        singleton: true,
        modelContext: {
          path: typeName,
          schemaHierarchy: []
        }
      };
    }
    
    // Check if it's a FHIR primitive type that maps to a FHIRPath type
    const mappedType = this.typeMapping[typeName];
    if (mappedType) {
      // For types that are both FHIRPath types and complex FHIR types (like Quantity),
      // we need to check if they have a schema
      // But skip primitive FHIRPath types that definitely don't have schemas
      const primitiveTypes = ['Boolean', 'String', 'Integer', 'Decimal', 'Date', 'DateTime', 'Time'];
      const isPrimitive = primitiveTypes.includes(mappedType);
      
      if (this.initialized && !isPrimitive) {
        const schema = await this.getSchema(typeName);
        if (schema) {
          // It's a complex type with properties
          const schemaHierarchy = await this.getSchemaHierarchyAsync(schema);
          return {
            type: mappedType,
            namespace: 'FHIR',
            name: typeName,
            singleton: true,
            modelContext: {
              path: typeName,
              schemaHierarchy,
              canonicalUrl: schema.url,
              version: schema.version
            }
          };
        }
      }
      
      // It's a pure primitive type without properties
      return {
        type: mappedType,
        namespace: 'FHIR',
        name: typeName,
        singleton: true,
        modelContext: {
          path: typeName,
          schemaHierarchy: []
        }
      };
    }
    
    // Complex types require initialization
    if (!this.initialized) {
      console.warn('FHIRModelProvider not initialized. Only primitive types available.');
      return undefined;
    }
    
    // Try to load schema lazily
    const schema = await this.getSchema(typeName);
    if (!schema) {
      // Schema not found - this is expected for non-type identifiers
      return undefined;
    }
    
    const schemaHierarchy = await this.getSchemaHierarchyAsync(schema);
    
    return {
      type: 'Any',  // Complex types are 'Any' in FHIRPath
      namespace: 'FHIR',
      name: typeName,
      singleton: true,
      modelContext: {
        path: typeName,
        schemaHierarchy,
        canonicalUrl: schema.url,
        version: schema.version
      }
    };
  }
  
  async getElementType( parentType: TypeInfo<FHIRModelContext>, propertyName: string): Promise<TypeInfo<FHIRModelContext> | undefined> {
    const context = parentType.modelContext;
    if (!context) return undefined;
    
    // Handle union types (polymorphic fields like value[x])
    if (context.isUnion && context.choices) {
      // For union types, check if the property exists on any of the choice types
      for (const choice of context.choices) {
        // Get the type for this choice - use type field which has the proper case
        const choiceTypeName = choice.type;
        const choiceType = await this.getType(choiceTypeName);
        if (choiceType) {
          // Try to get the property from this choice type
          const elementType = await this.getElementType(choiceType, propertyName);
          if (elementType) {
            // Found the property on this choice type
            return elementType;
          }
        }
      }
      // Property not found on any choice type
      return undefined;
    }
    
    // Search through schema hierarchy for the property
    for (const schema of context.schemaHierarchy) {
      const element = schema.elements?.[propertyName];
      if (!element) continue;
      
      const path = `${context.path}.${propertyName}`;
      
      // Handle choice types - check if element has choices array
      if (element.choices && Array.isArray(element.choices)) {
        return {
          type: 'Any',
          namespace: 'FHIR',
          name: propertyName,
          singleton: !element.array,
          modelContext: this.createUnionContext(element, path, schema)
        };
      }
      
      // Handle regular types
      const elementType = Array.isArray(element.type) ? element.type[0] : element.type;
      const fhirpathType = this.mapToFHIRPathType(elementType);
      
      // Load schema from cache for complex types
      let elementSchemaHierarchy: FHIRSchema[] = [];
      
      // Special handling for BackboneElement - it has inline elements
      if (elementType === 'BackboneElement' && element.elements) {
        // Create a synthetic schema for the inline BackboneElement
        const inlineSchema: FHIRSchema = {
          name: `${schema.name}.${propertyName}`,
          type: 'BackboneElement',
          url: `${schema.url}#${propertyName}`,
          version: schema.version,
          kind: 'complex-type',
          class: 'complex-type',
          elements: element.elements,
          base: 'BackboneElement'
        } as FHIRSchema;
        elementSchemaHierarchy = [inlineSchema];
      } else if (!this.typeMapping[elementType]) {
        // For complex types, we need to load the schema and its hierarchy
        const elementSchema = await this.getSchema(elementType);
        if (elementSchema) {
          elementSchemaHierarchy = await this.getSchemaHierarchyAsync(elementSchema);
        }
      }
      
      return {
        type: fhirpathType,
        namespace: 'FHIR',
        name: elementType,
        singleton: !element.array,
        modelContext: {
          path,
          schemaHierarchy: elementSchemaHierarchy,
          canonicalUrl: schema.url,
          version: schema.version
        }
      };
    }
    
    return undefined;
  }
  
  /**
   * Hand the provider a schema the caller already has, in the shape `getSchema`
   * returns. It is served from the cache from then on, by `getSchema` and by the
   * synchronous lookups that read the cache directly, so a subclass never needs to
   * touch the private cache. Registered under the given names, or by default under
   * `schema.name`, `schema.url` and the last segment of the url. A later
   * registration under the same name replaces the earlier one.
   *
   * @example
   *   // inside a subclass that serves schemas from its own resolver
   *   async getSchema(typeName: string) {
   *     const schema = resolve(typeName);
   *     if (schema) this.registerSchema(schema, typeName);
   *     return schema;
   *   }
   */
  registerSchema(schema: FHIRSchema, ...names: string[]): void {
    const keys = names.length > 0
      ? names
      : [schema.name, schema.url, schema.url ? this.extractTypeName(schema.url) : undefined];
    for (const key of keys) {
      if (typeof key === 'string' && key.length > 0) {
        this.schemaCache.set(key, schema);
      }
    }
    // Hierarchies built before may contain a schema this one replaces.
    this.hierarchyCache.clear();
  }

  /**
   * The type of ONE node: a FHIR type name and a path of element names below it,
   * ready to pass to `evaluate`/`analyze` as `inputType` — `singleton: true`
   * (one value is evaluated at a time, whatever the element's cardinality) and
   * with the model context the engine needs.
   *
   * Follows backbone elements (also inline elements of an `Element` type such as
   * `Timing.repeat`), `contentReference` (`Questionnaire.item.item`), and choice
   * elements both by base name (`value` -> the union of its choices) and by
   * concrete name (`valueQuantity` -> Quantity).
   *
   * The path is an array of element names or a dotted string; a dotted type name
   * with no path (`'Bundle.entry'`) is read the same way. Returns `undefined`
   * when the type or any element on the path does not exist.
   *
   * @example
   *   await provider.getNodeType('Bundle', ['entry']);
   *   await provider.getNodeType('Patient', 'contact.name');
   *   await provider.getNodeType('Questionnaire.item.item');
   */
  async getNodeType(
    typeName: string,
    path: string | readonly string[] = [],
  ): Promise<TypeInfo<FHIRModelContext> | undefined> {
    let names = typeof path === 'string' ? (path ? path.split('.') : []) : [...path];
    let rootName = typeName;
    if (names.length === 0 && typeName.includes('.')) {
      [rootName, ...names] = typeName.split('.') as [string, ...string[]];
    }
    let info = await this.getType(rootName);
    for (const name of names) {
      if (!info) {
        return undefined;
      }
      info = await this.getNodeElementType(info, name);
    }
    return info ? { ...info, singleton: true } : undefined;
  }

  /**
   * Complete a TypeInfo that names a FHIR type but carries no model context
   * (e.g. `{ type: 'Period', namespace: 'FHIR', name: 'Period', singleton: true }`
   * written by hand): returns the provider's TypeInfo for that type (`name`, or
   * `type` when it is not a System type; a dotted name is read as a path, see
   * `getNodeType`) with the caller's `singleton` kept. A TypeInfo that already has
   * a model context, or names a System type, is returned unchanged.
   *
   * `evaluate()` and `analyze()` call this for `inputType`; a caller may call it
   * itself to check a type before evaluating.
   *
   * @throws FHIRPathError MODEL_PROVIDER_REQUIRED when the provider does not
   *   know the type — instead of evaluating against an untyped input.
   */
  async completeTypeInfo(typeInfo: TypeInfo<FHIRModelContext>): Promise<TypeInfo<FHIRModelContext>> {
    if (typeInfo.modelContext !== undefined) {
      return typeInfo;
    }
    if (typeInfo.namespace !== undefined && typeInfo.namespace !== 'FHIR') {
      return typeInfo;
    }
    const systemTypes = ['Any', 'Boolean', 'String', 'Integer', 'Long', 'Decimal', 'Date', 'DateTime', 'Time', 'Quantity'];
    const typeName = typeInfo.name ?? (systemTypes.includes(typeInfo.type) ? undefined : typeInfo.type);
    if (!typeName) {
      return typeInfo;
    }
    const found = await this.getNodeType(typeName);
    if (!found) {
      throw new FHIRPathError(
        ErrorCodes.MODEL_PROVIDER_REQUIRED,
        `inputType names FHIR type '${typeName}' but has no modelContext, and the model provider does not know '${typeName}'. ` +
          `Pass the TypeInfo returned by modelProvider.getNodeType(type, path) or getType(type).`,
      );
    }
    return { ...found, singleton: typeInfo.singleton ?? found.singleton };
  }

  // One step of getNodeType: getElementType, plus contentReference, inline
  // elements of any type, and the full schema hierarchy of the result.
  private async getNodeElementType(
    parent: TypeInfo<FHIRModelContext>,
    name: string,
  ): Promise<TypeInfo<FHIRModelContext> | undefined> {
    const context = parent.modelContext;
    if (context && !context.isUnion) {
      for (const schema of context.schemaHierarchy) {
        const element = schema.elements?.[name];
        if (!element) {
          continue;
        }
        const path = `${context.path}.${name}`;
        const ref = (element as { elementReference?: string[] }).elementReference;
        if (!element.type && Array.isArray(ref) && ref.length > 0) {
          const target = await this.resolveElementReference(ref);
          if (!target?.elements) {
            return undefined;
          }
          return this.inlineTypeInfo(path, schema, target.type ?? 'BackboneElement', target.elements, !!element.array);
        }
        if (element.elements && typeof element.type === 'string' && !this.typeMapping[element.type]) {
          return this.inlineTypeInfo(path, schema, element.type, element.elements, !!element.array);
        }
        break;
      }
    }
    const result = await this.getElementType(parent, name);
    if (!result?.modelContext || result.modelContext.isUnion || result.modelContext.schemaHierarchy.length > 0) {
      return result;
    }
    // getElementType leaves Quantity-like types (mapped to System.Quantity) without schemas.
    const mapped = result.name ? this.typeMapping[result.name] : undefined;
    if (mapped === 'Quantity' && result.name) {
      const full = await this.getType(result.name);
      if (full?.modelContext) {
        return { ...result, modelContext: { ...result.modelContext, schemaHierarchy: full.modelContext.schemaHierarchy } };
      }
    }
    return result;
  }

  private async inlineTypeInfo(
    path: string,
    owner: FHIRSchema,
    baseType: string,
    elements: NonNullable<FHIRSchema['elements']>,
    array: boolean,
  ): Promise<TypeInfo<FHIRModelContext>> {
    const inlineSchema = {
      name: path,
      type: baseType,
      url: `${owner.url}#${path}`,
      version: owner.version,
      kind: 'complex-type',
      class: 'complex-type',
      elements,
      base: baseType,
    } as FHIRSchema;
    const baseSchema = await this.getSchema(baseType);
    const baseHierarchy = baseSchema ? await this.getSchemaHierarchyAsync(baseSchema) : [];
    return {
      type: this.mapToFHIRPathType(baseType),
      namespace: 'FHIR',
      name: baseType,
      singleton: !array,
      modelContext: {
        path,
        schemaHierarchy: [inlineSchema, ...baseHierarchy],
        canonicalUrl: owner.url,
        version: owner.version,
      },
    };
  }

  // ['http://hl7.org/fhir/StructureDefinition/Questionnaire', 'elements', 'item'] -> that element
  private async resolveElementReference(ref: string[]): Promise<{ type?: string; elements?: FHIRSchema['elements'] } | undefined> {
    const schema = await this.getSchema(this.extractTypeName(ref[0]!));
    let node: unknown = schema;
    for (const key of ref.slice(1)) {
      if (!node || typeof node !== 'object') {
        return undefined;
      }
      node = (node as Record<string, unknown>)[key];
    }
    if (!node || typeof node !== 'object') {
      return undefined;
    }
    return node as { type?: string; elements?: FHIRSchema['elements'] };
  }

  ofType(
    type: TypeInfo<FHIRModelContext>,
    typeName: TypeName
  ): TypeInfo<FHIRModelContext> | undefined {
    const context = type.modelContext;
    
    // Handle union types
    if (context?.isUnion && context?.choices) {
      for (const choice of context.choices) {
        if (choice.type === typeName) {
          return {
            type: choice.type,
            namespace: 'FHIR',
            name: choice.code,
            singleton: type.singleton,
            modelContext: {
              path: context.path + `[${choice.code}]`,
              schemaHierarchy: [],
              canonicalUrl: context.canonicalUrl,
              version: context.version
            }
          };
        }
      }
      return undefined;
    }
    
    // For non-union types, check if the type matches or is a subtype
    // First check direct match on FHIRPath type
    if (type.type === typeName) {
      return type;
    }
    
    // Check if the type name matches
    if (type.name === typeName) {
      return type;
    }
    
    // Check if any of the schemas in the hierarchy match
    if (context?.schemaHierarchy) {
      for (const schema of context.schemaHierarchy) {
        if (schema.type === typeName || schema.name === typeName) {
          return type;
        }
      }
    }
    
    return undefined;
  }
  
  getElementNames(parentType: TypeInfo<FHIRModelContext>): string[] {
    const context = parentType.modelContext;
    if (!context) return [];
    
    const names: Set<string> = new Set();
    
    // Collect properties from all schemas in hierarchy
    for (const schema of context.schemaHierarchy) {
      if (schema.elements) {
        // Filter out choice-specific elements (e.g., deceasedBoolean when deceased exists)
        Object.keys(schema.elements).forEach(name => {
          const element = schema.elements![name];
          if (element && !element.choiceOf) {
            names.add(name);
          }
        });
      }
    }
    
    return Array.from(names);
  }

  async getChildrenType(parentType: TypeInfo<FHIRModelContext>): Promise<TypeInfo<FHIRModelContext> | undefined> {
    const elementNames = this.getElementNames(parentType);
    if (elementNames.length === 0) return undefined;
    
    // Collect all unique child types
    const childTypes = new Map<string, TypeInfo<FHIRModelContext>>();
    
    for (const elementName of elementNames) {
      const elementType = await this.getElementType(parentType, elementName);
      if (elementType) {
        // Use a combination of namespace and name as key to deduplicate
        const key = `${elementType.namespace || ''}.${elementType.name || elementType.type}`;
        childTypes.set(key, elementType);
      }
    }
    
    if (childTypes.size === 0) return undefined;
    
    // Create a union type representing all possible children
    return {
      type: 'Any',
      namespace: parentType.namespace,
      name: 'ChildrenUnion',
      singleton: false, // children() always returns a collection
      modelContext: {
        path: `${parentType.modelContext?.path || ''}.children()`,
        schemaHierarchy: [],
        isUnion: true,
        choices: Array.from(childTypes.values()).map(type => ({
          type: type.type as TypeName,
          code: type.name || type.type,
          namespace: type.namespace,
          modelContext: type.modelContext
        }))
      } as FHIRModelContext
    };
  }
  
  // Async helper methods for loading additional schemas
  async loadType(typeName: string): Promise<TypeInfo<FHIRModelContext> | undefined> {
    await this.getSchema(typeName);
    return this.getType(typeName);
  }

  // Get detailed information about elements of a type
  async getElements(typeName: string): Promise<Array<{ name: string; type: string; documentation?: string }>> {
    if (!this.initialized) {
      console.warn('FHIRModelProvider not initialized. Cannot get elements.');
      return [];
    }

    // Load schema lazily using the public getSchema method
    const schema = await this.getSchema(typeName);
    if (!schema || !schema.elements) {
      return [];
    }

    const elements: Array<{ name: string; type: string; documentation?: string }> = [];
    
    // Get all elements from this schema and its hierarchy
    const schemaHierarchy = await this.getSchemaHierarchyAsync(schema);
    const addedElements = new Set<string>();
    
    for (const currentSchema of schemaHierarchy) {
      if (currentSchema.elements) {
        for (const [elementName, element] of Object.entries(currentSchema.elements)) {
          // Skip choice-specific elements and already added elements
          if (element && !element.choiceOf && !addedElements.has(elementName)) {
            const elementType = Array.isArray(element.type) ? element.type[0] : element.type;
            elements.push({
              name: elementName,
              type: elementType + (element.array ? '[]' : ''),
              documentation: element.short
            });
            addedElements.add(elementName);
          }
        }
      }
    }
    
    return elements;
  }
  
  async getResourceTypes(): Promise<string[]> {
    if (this.resourceTypesCache) {
      return this.resourceTypesCache;
    }
    
    const resources = await this.search({
      kind: 'resource' 
    });
    
    this.resourceTypesCache = resources
      .filter(r => r.resourceType === 'StructureDefinition')
      .map(r => r as unknown as StructureDefinition)
      .filter(sd => sd.derivation !== 'constraint')
      .map(sd => sd.name)
      .filter((name): name is string => !!name)
      .sort();
      
    return this.resourceTypesCache || [];
  }
  
  async getComplexTypes(): Promise<string[]> {
    if (this.complexTypesCache) {
      return this.complexTypesCache;
    }
    
    const resources = await this.search({
      kind: 'complex-type' 
    });
    
    this.complexTypesCache = resources
      .filter(r => r.resourceType === 'StructureDefinition')
      .map(r => r as unknown as StructureDefinition)
      .filter(sd => {
        // Only include base complex types, not extensions or constraints
        return sd.type !== 'Extension' &&
               sd.derivation !== 'constraint' &&
               !sd.name?.includes('.') && // Skip nested types
               (!sd.abstract || sd.name === 'BackboneElement'); // Keep BackboneElement
      })
      .map(sd => sd.name)
      .filter((name): name is string => !!name)
      .sort();
      
    return this.complexTypesCache || [];
  }
  
  async getPrimitiveTypes(): Promise<string[]> {
    if (this.primitiveTypesCache) {
      return this.primitiveTypesCache;
    }
    
    const resources = await this.search({
      kind: 'primitive-type' 
    });
    
    // Get FHIR primitive names and map to FHIRPath names
    const fhirPrimitives = resources
      .filter(r => r.resourceType === 'StructureDefinition')
      .map(r => (r as unknown as StructureDefinition).name)
      .filter((name): name is string => !!name);
    
    this.primitiveTypesCache = fhirPrimitives.sort();
      
    return this.primitiveTypesCache || [];
  }

}