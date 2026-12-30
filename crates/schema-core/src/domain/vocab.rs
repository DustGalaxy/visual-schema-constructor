use std::collections::{BTreeMap, HashSet, VecDeque};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use super::error::CoreError;

const FULL_SCHEMAORG_VOCAB_JSON: &str = include_str!("../../../../data/vocab/schemaorg.v1.json");

static FULL_SCHEMAORG_VOCAB: OnceLock<SchemaVocab> = OnceLock::new();

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TypeDef {
    #[serde(default)]
    pub parents: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PropDef {
    #[serde(default)]
    pub domains: Vec<String>,
    #[serde(default)]
    pub ranges: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SchemaVocab {
    pub version: String,
    pub types: BTreeMap<String, TypeDef>,
    pub properties: BTreeMap<String, PropDef>,
}

impl SchemaVocab {
    pub fn from_json_str(json: &str) -> Result<Self, CoreError> {
        Ok(serde_json::from_str(json)?)
    }

    /// Returns the raw compact JSON of the bundled full official Schema.org vocabulary.
    pub fn full_schemaorg_json() -> &'static str {
        FULL_SCHEMAORG_VOCAB_JSON
    }

    /// Returns a lazily-parsed static reference to the full official Schema.org vocabulary
    /// (1,000+ types and 1,690+ properties).
    pub fn full_schemaorg() -> Result<&'static Self, CoreError> {
        if let Some(vocab) = FULL_SCHEMAORG_VOCAB.get() {
            return Ok(vocab);
        }
        let parsed = Self::from_json_str(FULL_SCHEMAORG_VOCAB_JSON)?;
        Ok(FULL_SCHEMAORG_VOCAB.get_or_init(|| parsed))
    }

    pub fn is_known_type(&self, ty: &str) -> bool {
        self.types.contains_key(ty)
    }

    /// Returns true if `ty` equals `ancestor` or inherits from `ancestor` via `parents`.
    pub fn is_subtype_of(&self, ty: &str, ancestor: &str) -> bool {
        if ty == ancestor {
            return true;
        }
        let mut visited = HashSet::new();
        let mut queue = VecDeque::new();
        visited.insert(ty);
        queue.push_back(ty);

        while let Some(curr) = queue.pop_front() {
            if let Some(def) = self.types.get(curr) {
                for parent in &def.parents {
                    if parent == ancestor {
                        return true;
                    }
                    if visited.insert(parent.as_str()) {
                        queue.push_back(parent.as_str());
                    }
                }
            }
        }
        false
    }

    /// Checks whether `prop` is defined in the vocabulary and allowed on `ty` (or any of its ancestors).
    pub fn is_property_allowed_for_type(&self, prop: &str, ty: &str) -> bool {
        let Some(prop_def) = self.properties.get(prop) else {
            return false;
        };
        prop_def
            .domains
            .iter()
            .any(|domain| self.is_subtype_of(ty, domain))
    }

    /// Built-in compact vocabulary covering Thing, the 8 MVP agency types, and common supporting types.
    pub fn minimal_builtin() -> Self {
        let mut types = BTreeMap::new();
        let mut add_type = |name: &str, parents: &[&str]| {
            types.insert(
                name.to_string(),
                TypeDef {
                    parents: parents.iter().map(|s| (*s).to_string()).collect(),
                    description: String::new(),
                },
            );
        };

        add_type("Thing", &[]);
        add_type("CreativeWork", &["Thing"]);
        add_type("Article", &["CreativeWork"]);
        add_type("BlogPosting", &["Article"]);
        add_type("WebSite", &["CreativeWork"]);
        add_type("WebPage", &["CreativeWork"]);
        add_type("FAQPage", &["WebPage"]);
        add_type("ItemList", &["Intangible"]);
        add_type("BreadcrumbList", &["ItemList"]);
        add_type("Intangible", &["Thing"]);
        add_type("ListItem", &["Intangible"]);
        add_type("Offer", &["Intangible"]);
        add_type("Rating", &["Intangible"]);
        add_type("AggregateRating", &["Rating"]);
        add_type("StructuredValue", &["Intangible"]);
        add_type("ContactPoint", &["StructuredValue"]);
        add_type("PostalAddress", &["ContactPoint"]);
        add_type("GeoCoordinates", &["StructuredValue"]);
        add_type("OpeningHoursSpecification", &["StructuredValue"]);
        add_type("Action", &["Thing"]);
        add_type("SearchAction", &["Action"]);
        add_type("Organization", &["Thing"]);
        add_type("LocalBusiness", &["Organization", "Place"]);
        add_type("Place", &["Thing"]);
        add_type("Person", &["Thing"]);
        add_type("Product", &["Thing"]);
        add_type("Service", &["Intangible"]);
        add_type("Comment", &["CreativeWork"]);
        add_type("Answer", &["Comment"]);
        add_type("Question", &["Comment"]);
        add_type("MediaObject", &["CreativeWork"]);
        add_type("ImageObject", &["MediaObject"]);
        add_type("VideoObject", &["MediaObject"]);
        add_type("Brand", &["Intangible"]);

        let mut properties = BTreeMap::new();
        let mut add_prop = |name: &str, domains: &[&str], ranges: &[&str]| {
            properties.insert(
                name.to_string(),
                PropDef {
                    domains: domains.iter().map(|s| (*s).to_string()).collect(),
                    ranges: ranges.iter().map(|s| (*s).to_string()).collect(),
                    description: String::new(),
                },
            );
        };

        add_prop("name", &["Thing"], &["Text"]);
        add_prop("description", &["Thing"], &["Text"]);
        add_prop("url", &["Thing"], &["URL"]);
        add_prop("image", &["Thing"], &["URL", "ImageObject"]);
        add_prop("sameAs", &["Thing"], &["URL"]);
        add_prop("mainEntityOfPage", &["Thing"], &["URL", "CreativeWork"]);

        add_prop(
            "logo",
            &["Organization", "Brand", "Product"],
            &["URL", "ImageObject"],
        );
        add_prop(
            "telephone",
            &["Organization", "Place", "ContactPoint", "Person"],
            &["Text"],
        );
        add_prop(
            "email",
            &["Organization", "ContactPoint", "Person"],
            &["Text"],
        );
        add_prop(
            "address",
            &["Organization", "Place", "Person"],
            &["PostalAddress", "Text"],
        );
        add_prop(
            "contactPoint",
            &["Organization", "Person"],
            &["ContactPoint"],
        );
        add_prop("contactType", &["ContactPoint"], &["Text"]);
        add_prop("streetAddress", &["PostalAddress"], &["Text"]);
        add_prop("addressLocality", &["PostalAddress"], &["Text"]);
        add_prop("addressRegion", &["PostalAddress"], &["Text"]);
        add_prop("postalCode", &["PostalAddress"], &["Text"]);
        add_prop("addressCountry", &["PostalAddress"], &["Text"]);
        add_prop("geo", &["Place"], &["GeoCoordinates"]);
        add_prop("latitude", &["GeoCoordinates"], &["Number", "Text"]);
        add_prop("longitude", &["GeoCoordinates"], &["Number", "Text"]);
        add_prop(
            "openingHoursSpecification",
            &["Place", "LocalBusiness"],
            &["OpeningHoursSpecification"],
        );
        add_prop("priceRange", &["LocalBusiness"], &["Text"]);

        add_prop("potentialAction", &["Thing"], &["Action"]);
        add_prop("inLanguage", &["CreativeWork"], &["Text"]);
        add_prop("target", &["Action"], &["Text", "URL"]);
        add_prop("query-input", &["SearchAction"], &["Text"]);

        add_prop("headline", &["CreativeWork"], &["Text"]);
        add_prop("datePublished", &["CreativeWork"], &["Date", "DateTime"]);
        add_prop("dateModified", &["CreativeWork"], &["Date", "DateTime"]);
        add_prop("author", &["CreativeWork"], &["Person", "Organization"]);
        add_prop("publisher", &["CreativeWork"], &["Organization", "Person"]);
        add_prop("text", &["CreativeWork"], &["Text"]);
        add_prop("embedUrl", &["MediaObject"], &["URL"]);

        add_prop(
            "offers",
            &["Product", "Service", "CreativeWork"],
            &["Offer"],
        );
        add_prop("sku", &["Product"], &["Text"]);
        add_prop(
            "brand",
            &["Product", "Organization"],
            &["Brand", "Organization"],
        );
        add_prop(
            "aggregateRating",
            &["Product", "Service", "Organization", "LocalBusiness"],
            &["AggregateRating"],
        );
        add_prop("price", &["Offer"], &["Number", "Text"]);
        add_prop("priceCurrency", &["Offer"], &["Text"]);
        add_prop("availability", &["Offer"], &["Text", "URL"]);
        add_prop("ratingValue", &["Rating"], &["Number", "Text"]);
        add_prop("reviewCount", &["AggregateRating"], &["Integer"]);
        add_prop("provider", &["Service"], &["Organization", "Person"]);
        add_prop("serviceType", &["Service"], &["Text"]);
        add_prop(
            "areaServed",
            &["Service", "ContactPoint"],
            &["Text", "Place"],
        );

        add_prop("itemListElement", &["ItemList"], &["ListItem"]);
        add_prop("position", &["ListItem"], &["Integer", "Text"]);
        add_prop("item", &["ListItem"], &["Thing", "URL"]);

        add_prop("mainEntity", &["WebPage"], &["Thing", "Question"]);
        add_prop("acceptedAnswer", &["Question"], &["Answer"]);

        Self {
            version: "builtin-mvp-0.1".to_string(),
            types,
            properties,
        }
    }
}
