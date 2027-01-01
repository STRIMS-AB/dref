package dev.dref;

import dev.regl.Range;
import dev.regl.Rule;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.*;

/**
 * Compares two {@link DrefDomain} revisions and classifies every structural and contract change as
 * {@link Severity#BREAKING} or {@link Severity#NON_BREAKING} (specification §5.4). A change in an
 * extension is {@link Severity#UNKNOWN}, unless a judge given for its key tells more.
 */
public final class DrefCompatibility {

    public enum Severity {
        /** Records, readers or writers of the old revision may fail with the new one. */
        BREAKING,
        /** What worked before still works. */
        NON_BREAKING,
        /** DRef cannot tell: an extension means what its owner says. */
        UNKNOWN
    }

    /**
     * One change. {@code model} is null when it is about the domain, {@code property} when it is about
     * the model or the domain. {@code extension} is the key of the extension that changed, null when
     * the change is about anything else.
     */
    public record Change(
        Severity severity,
        String model,
        String property,
        String code,
        String message,
        String extension
    ) {
        public Change(Severity severity, String model, String property, String code, String message) {
            this(severity, model, property, code, message, null);
        }
    }

    /** What a caller knows of the extensions under one key. */
    @FunctionalInterface
    public interface ExtensionJudge {
        /**
         * Says what a change means.
         *
         * @param before what the extension held, null when it was added
         * @param after  what it holds now, null when it was removed
         * @return {@code BREAKING} or {@code NON_BREAKING}; after anything else the change stays {@code UNKNOWN}
         */
        Severity judge(Map<String, Object> before, Map<String, Object> after);
    }

    private DrefCompatibility() {}

    public static List<Change> diff(DrefDomain before, DrefDomain after) {
        return diff(before, after, Map.of());
    }

    /** As {@link #diff(DrefDomain, DrefDomain)}, with a judge for each key of the extensions the caller knows. */
    public static List<Change> diff(DrefDomain before, DrefDomain after, Map<String, ExtensionJudge> judges) {
        List<Change> changes = new ArrayList<>();
        Map<String, DomainModel> beforeModels = indexModels(before);
        Map<String, DomainModel> afterModels = indexModels(after);
        diffExtensions(null, null, before == null ? Map.of() : before.extensions(),
                after == null ? Map.of() : after.extensions(), judges, changes);

        for (DomainModel bm : beforeModels.values()) {
            DomainModel am = afterModels.get(bm.name());
            if (am == null) {
                changes.add(new Change(Severity.BREAKING, bm.name(), null, "modelRemoved",
                        "Model '" + bm.name() + "' was removed."));
                continue;
            }
            diffModel(bm, am, formatsOf(before), formatsOf(after), judges, changes);
        }
        for (DomainModel am : afterModels.values()) {
            if (!beforeModels.containsKey(am.name())) {
                changes.add(new Change(Severity.NON_BREAKING, am.name(), null, "modelAdded",
                        "Model '" + am.name() + "' was added."));
            }
        }
        return List.copyOf(changes);
    }

    /** Whether every change is {@code NON_BREAKING}: one that DRef cannot tell is not known to be compatible. */
    public static boolean isCompatible(List<Change> changes) {
        return changes.stream().allMatch(c -> c.severity() == Severity.NON_BREAKING);
    }

    private static Formats formatsOf(DrefDomain domain) {
        return domain == null ? Formats.ISO : domain.formats();
    }

    private static Map<String, DomainModel> indexModels(DrefDomain domain) {
        Map<String, DomainModel> map = new LinkedHashMap<>();
        if (domain != null) {
            for (DomainModel m : domain.models()) {
                if (m.name() != null) map.putIfAbsent(m.name(), m);
            }
        }
        return map;
    }

    private static void diffModel(DomainModel before, DomainModel after, Formats beforeFormats,
                                  Formats afterFormats, Map<String, ExtensionJudge> judges, List<Change> changes) {
        String m = before.name();
        if (!Objects.equals(before.scope(), after.scope())) {
            changes.add(new Change(Severity.BREAKING, m, null, "modelScopeChanged",
                    "Model '" + m + "' scope changed from '" + before.scope() + "' to '" + after.scope() + "'."));
        }
        if (before.authority() != after.authority()) {
            changes.add(new Change(Severity.BREAKING, m, null, "modelAuthorityChanged",
                    "Model '" + m + "' authority changed from '" + before.authority().getValue()
                            + "' to '" + after.authority().getValue() + "'."));
        }
        diffTtl(m, before.ttl(), after.ttl(), changes);
        diffCount(m, before.count(), after.count(), changes);
        if (before.deprecated() != after.deprecated()) {
            changes.add(new Change(Severity.NON_BREAKING, m, null,
                    after.deprecated() ? "modelDeprecated" : "modelUndeprecated",
                    after.deprecated() ? "Model '" + m + "' was marked deprecated." : "Model '" + m + "' deprecation was removed."));
        }
        if (before.isEphemeral() != after.isEphemeral()) {
            changes.add(new Change(after.isEphemeral() ? Severity.BREAKING : Severity.NON_BREAKING, m, null,
                    after.isEphemeral() ? "modelMadeEphemeral" : "modelMadeDurable",
                    "Model '" + m + "' became " + (after.isEphemeral() ? "ephemeral." : "durable.")));
        }
        diffExtensions(m, null, before.extensions(), after.extensions(), judges, changes);
        if (!Objects.equals(blankToNull(before.display()), blankToNull(after.display()))) {
            changes.add(new Change(Severity.NON_BREAKING, m, null, "modelDisplayChanged",
                    "Model '" + m + "' display template changed."));
        }
        if (!Objects.equals(blankToNull(before.description()), blankToNull(after.description()))) {
            changes.add(new Change(Severity.NON_BREAKING, m, null, "modelDescriptionChanged",
                    "Model '" + m + "' description changed."));
        }

        diffMappings(m, before.mapsFrom(), after.mapsFrom(), changes);
        diffProperties(before, after, beforeFormats, afterFormats, judges, changes);
    }

    /** One change for each key whose extension is not the same: added, removed, or with something else in it. */
    private static void diffExtensions(String m, String p, Map<String, Object> before, Map<String, Object> after,
                                       Map<String, ExtensionJudge> judges, List<Change> changes) {
        Set<String> keys = new LinkedHashSet<>(before.keySet());
        keys.addAll(after.keySet());
        for (String key : keys) {
            Object b = before.get(key);
            Object a = after.get(key);
            if (Values.equal(b, a)) continue;
            String where = m == null ? "the domain" : "'" + (p == null ? m : m + "." + p) + "'";
            changes.add(new Change(judge(judges.get(key), b, a), m, p, "extensionChanged",
                    "Extension '" + key + "' of " + where + " was "
                            + (b == null ? "added." : a == null ? "removed." : "changed."), key));
        }
    }

    @SuppressWarnings("unchecked")
    private static Severity judge(ExtensionJudge judge, Object before, Object after) {
        boolean objects = (before == null || before instanceof Map<?, ?>) && (after == null || after instanceof Map<?, ?>);
        Severity said = judge == null || !objects ? null
                : judge.judge((Map<String, Object>) before, (Map<String, Object>) after);
        return said == null ? Severity.UNKNOWN : said;
    }

    private static void diffTtl(String m, String beforeTtl, String afterTtl, List<Change> changes) {
        BigInteger b = parseTtlSafe(beforeTtl);
        BigInteger a = parseTtlSafe(afterTtl);
        if (Objects.equals(b, a)) return;
        if (a != null && (b == null || a.compareTo(b) < 0)) {
            changes.add(new Change(Severity.BREAKING, m, null, "ttlShortened",
                    "Model '" + m + "' ttl shortened from " + (beforeTtl == null ? "none" : beforeTtl)
                            + " to " + afterTtl + "."));
        } else {
            changes.add(new Change(Severity.NON_BREAKING, m, null, "ttlLengthened",
                    "Model '" + m + "' ttl lengthened from " + beforeTtl
                            + " to " + (afterTtl == null ? "none" : afterTtl) + "."));
        }
    }

    private static void diffCount(String m, Range before, Range after, List<Change> changes) {
        int bMin = minOf(before);
        int aMin = minOf(after);
        if (bMin != aMin) {
            if (aMin > bMin) {
                changes.add(new Change(Severity.BREAKING, m, null, "countMinRaised",
                        "Model '" + m + "' count.min raised from " + bMin + " to " + aMin + "."));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, null, "countMinLowered",
                        "Model '" + m + "' count.min lowered from " + bMin + " to " + aMin + "."));
            }
        }
        Integer bMax = before != null ? before.max() : null;
        Integer aMax = after != null ? after.max() : null;
        if (!Objects.equals(bMax, aMax)) {
            if (aMax != null && (bMax == null || aMax < bMax)) {
                changes.add(new Change(Severity.BREAKING, m, null, "countMaxLowered",
                        "Model '" + m + "' count.max lowered from " + bMax + " to " + aMax + "."));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, null, "countMaxRaised",
                        "Model '" + m + "' count.max raised from " + bMax + " to " + aMax + "."));
            }
        }
    }

    /** What a range starts at: 0 when it does not say. */
    private static int minOf(Range range) {
        return range == null || range.min() == null ? 0 : range.min();
    }

    private static void diffMappings(String m, List<MappingDefinition> before, List<MappingDefinition> after,
                                     List<Change> changes) {
        Set<String> bNames = new LinkedHashSet<>();
        for (MappingDefinition d : before) bNames.add(d.name());
        Set<String> aNames = new LinkedHashSet<>();
        for (MappingDefinition d : after) aNames.add(d.name());
        for (String name : bNames) {
            if (!aNames.contains(name)) {
                changes.add(new Change(Severity.BREAKING, m, null, "mappingRemoved",
                        "Mapping '" + name + "' was removed from model '" + m + "'."));
            }
        }
        for (String name : aNames) {
            if (!bNames.contains(name)) {
                changes.add(new Change(Severity.NON_BREAKING, m, null, "mappingAdded",
                        "Mapping '" + name + "' was added to model '" + m + "'."));
            }
        }
    }

    private static void diffProperties(DomainModel before, DomainModel after, Formats beforeFormats,
                                       Formats afterFormats, Map<String, ExtensionJudge> judges, List<Change> changes) {
        String m = before.name();
        Map<String, Property> bProps = new LinkedHashMap<>();
        for (Property p : before.properties()) bProps.putIfAbsent(p.name(), p);
        Map<String, Property> aProps = new LinkedHashMap<>();
        for (Property p : after.properties()) aProps.putIfAbsent(p.name(), p);

        for (Property bp : bProps.values()) {
            Property ap = aProps.get(bp.name());
            if (ap == null) {
                changes.add(new Change(Severity.BREAKING, m, bp.name(), "propertyRemoved",
                        "Property '" + m + "." + bp.name() + "' was removed."));
                continue;
            }
            diffProperty(before, after, bp, ap, judges, changes);
            diffFormat(m, bp, ap, beforeFormats, afterFormats, changes);
        }
        for (Property ap : aProps.values()) {
            if (!bProps.containsKey(ap.name())) {
                if (ap.required()) {
                    changes.add(new Change(Severity.BREAKING, m, ap.name(), "requiredPropertyAdded",
                            "Required property '" + m + "." + ap.name() + "' was added."));
                } else {
                    changes.add(new Change(Severity.NON_BREAKING, m, ap.name(), "propertyAdded",
                            "Optional property '" + m + "." + ap.name() + "' was added."));
                }
            }
        }
    }

    private static void diffProperty(DomainModel bm, DomainModel am, Property bp, Property ap,
                                     Map<String, ExtensionJudge> judges, List<Change> changes) {
        String m = bm.name();
        String p = bp.name();
        if (bp.type() != ap.type()) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyTypeChanged",
                    "Property '" + m + "." + p + "' type changed from " + bp.type() + " to " + ap.type() + "."));
        }
        if (!Objects.equals(bp.referenceModelName(), ap.referenceModelName())) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyReferenceChanged",
                    "Property '" + m + "." + p + "' reference target changed from '"
                            + bp.referenceModelName() + "' to '" + ap.referenceModelName() + "'."));
        }
        if (!Objects.equals(bp.embeddedModelName(), ap.embeddedModelName())) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyEmbeddedValueChanged",
                    "Property '" + m + "." + p + "' embedded value changed from '"
                            + bp.embeddedModelName() + "' to '" + ap.embeddedModelName() + "'."));
        }
        if (bp.list() != ap.list()) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyListChanged",
                    "Property '" + m + "." + p + "' list flag changed from " + bp.list() + " to " + ap.list() + "."));
        }
        if (bp.key() != ap.key()) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyKeyChanged",
                    "Property '" + m + "." + p + "' key flag changed from " + bp.key() + " to " + ap.key() + "."));
        }
        if (bp.required() != ap.required()) {
            changes.add(new Change(ap.required() ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    ap.required() ? "propertyMadeRequired" : "propertyMadeOptional",
                    "Property '" + m + "." + p + "' became " + (ap.required() ? "required." : "optional.")));
        }
        if (bp.isImmutable() != ap.isImmutable()) {
            changes.add(new Change(ap.isImmutable() ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    ap.isImmutable() ? "propertyMadeImmutable" : "propertyMadeMutable",
                    "Property '" + m + "." + p + "' became " + (ap.isImmutable() ? "immutable." : "mutable.")));
        }
        ModelAuthority bAuth = bp.authority() != null ? bp.authority() : bm.authority();
        ModelAuthority aAuth = ap.authority() != null ? ap.authority() : am.authority();
        if (bAuth != aAuth) {
            changes.add(new Change(Severity.BREAKING, m, p, "propertyAuthorityChanged",
                    "Property '" + m + "." + p + "' effective authority changed from '"
                            + bAuth.getValue() + "' to '" + aAuth.getValue() + "'."));
        }
        // The property's own: a change inside an embedded value is told on the value's model.
        Sensitivity bSens = bp.ownSensitivity();
        Sensitivity aSens = ap.ownSensitivity();
        if (bSens != aSens) {
            changes.add(new Change(aSens.isStricterThan(bSens) ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    aSens.isStricterThan(bSens) ? "sensitivityTightened" : "sensitivityRelaxed",
                    "Property '" + m + "." + p + "' sensitivity changed from '"
                            + bSens.getValue() + "' to '" + aSens.getValue() + "'."));
        }
        if (bp.deprecated() != ap.deprecated()) {
            changes.add(new Change(Severity.NON_BREAKING, m, p,
                    ap.deprecated() ? "propertyDeprecated" : "propertyUndeprecated",
                    "Property '" + m + "." + p + "' " + (ap.deprecated() ? "was marked deprecated." : "deprecation was removed.")));
        }
        boolean bEph = bp.effectiveEphemeral(bm);
        boolean aEph = ap.effectiveEphemeral(am);
        if (bEph != aEph) {
            // The records stored so far do not have it: that breaks a required property, unless there are none.
            boolean missing = ap.required() && !bm.durable().properties().isEmpty();
            changes.add(new Change(aEph || missing ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    aEph ? "propertyMadeEphemeral" : "propertyMadeDurable",
                    "Property '" + m + "." + p + "' became " + (aEph ? "ephemeral." : "durable.")));
        }
        diffExtensions(m, p, bp.extensions(), ap.extensions(), judges, changes);
        if (!Objects.equals(blankToNull(bp.unit()), blankToNull(ap.unit()))) {
            changes.add(new Change(Severity.NON_BREAKING, m, p, "propertyUnitChanged",
                    "Property '" + m + "." + p + "' unit changed."));
        }
        diffRelation(m, p, bp.relation(), ap.relation(), changes);
        diffRules(m, p, bp.rules(), ap.rules(), changes);
    }

    /** The form the values of a date or time are written in: one that stays of its type may be written in another. */
    private static void diffFormat(String m, Property bp, Property ap, Formats before, Formats after,
                                   List<Change> changes) {
        if (bp.type() != ap.type() || !bp.type().isTemporal()) return;
        String was = before.outputSpec(bp.type());
        String is = after.outputSpec(ap.type());
        if (was.equals(is)) return;
        changes.add(new Change(Severity.BREAKING, m, bp.name(), "propertyFormatChanged",
                "Property '" + m + "." + bp.name() + "' format changed from '" + was + "' to '" + is + "'."));
    }

    private static void diffRelation(String m, String p, PropertyRelation before, PropertyRelation after,
                                     List<Change> changes) {
        String bAs = before != null ? before.as() : null;
        String aAs = after != null ? after.as() : null;
        if (!Objects.equals(bAs, aAs)) {
            if (bAs != null) {
                changes.add(new Change(Severity.BREAKING, m, p, aAs == null ? "relationRemoved" : "relationRenamed",
                        "Relation '" + bAs + "' on '" + m + "." + p + "' was "
                                + (aAs == null ? "removed." : "renamed to '" + aAs + "'.")));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, p, "relationAdded",
                        "Relation '" + aAs + "' was added to '" + m + "." + p + "'."));
            }
        }
        String bInv = before != null ? before.inverse() : null;
        String aInv = after != null ? after.inverse() : null;
        if (!Objects.equals(bInv, aInv)) {
            if (bInv != null) {
                changes.add(new Change(Severity.BREAKING, m, p, aInv == null ? "inverseRelationRemoved" : "inverseRelationRenamed",
                        "Inverse relation '" + bInv + "' on '" + m + "." + p + "' was "
                                + (aInv == null ? "removed." : "renamed to '" + aInv + "'.")));
            } else {
                changes.add(new Change(Severity.NON_BREAKING, m, p, "inverseRelationAdded",
                        "Inverse relation '" + aInv + "' was added to '" + m + "." + p + "'."));
            }
        }
    }

    private static void diffRules(String m, String p, List<Rule> before, List<Rule> after, List<Change> changes) {
        Map<String, List<Rule>> bByCode = groupRules(before);
        Map<String, List<Rule>> aByCode = groupRules(after);
        Set<String> allCodes = new LinkedHashSet<>(bByCode.keySet());
        allCodes.addAll(aByCode.keySet());

        for (String code : allCodes) {
            List<Rule> br = bByCode.getOrDefault(code, List.of());
            List<Rule> ar = aByCode.getOrDefault(code, List.of());
            if (br.size() == 1 && ar.size() == 1) {
                diffSingleRule(m, p, br.get(0), ar.get(0), changes);
                continue;
            }
            for (Rule r : ar) {
                if (!containsEquivalentRule(br, r)) {
                    boolean breaking = !r.warnOnly();
                    changes.add(new Change(breaking ? Severity.BREAKING : Severity.NON_BREAKING, m, p, "ruleAdded",
                            "Rule '" + code + "' was added to '" + m + "." + p + "'."));
                }
            }
            for (Rule r : br) {
                if (!containsEquivalentRule(ar, r)) {
                    changes.add(new Change(Severity.NON_BREAKING, m, p, "ruleRemoved",
                            "Rule '" + code + "' was removed from '" + m + "." + p + "'."));
                }
            }
        }
    }

    private static void diffSingleRule(String m, String p, Rule b, Rule a, List<Change> changes) {
        String code = b.code();
        if (b.warnOnly() != a.warnOnly()) {
            changes.add(new Change(!a.warnOnly() ? Severity.BREAKING : Severity.NON_BREAKING, m, p,
                    !a.warnOnly() ? "rulePromotedToError" : "ruleDemotedToWarn",
                    "Rule '" + code + "' on '" + m + "." + p + "' severity changed to "
                            + (a.warnOnly() ? "warn." : "error.")));
        }
        if (sameParameter(b.value(), a.value())) return;
        if (a.warnOnly()) {
            changes.add(new Change(Severity.NON_BREAKING, m, p, "ruleChanged",
                    "Warning rule '" + code + "' on '" + m + "." + p + "' changed."));
            return;
        }
        if (acceptsAll(code, b.value(), a.value())) {
            changes.add(new Change(Severity.NON_BREAKING, m, p, "ruleRelaxed",
                    "Rule '" + code + "' on '" + m + "." + p + "' was relaxed."));
        } else {
            changes.add(new Change(Severity.BREAKING, m, p, "ruleTightened",
                    "Rule '" + code + "' on '" + m + "." + p + "' was tightened or changed."));
        }
    }

    private static boolean sameParameter(Object b, Object a) {
        if (b instanceof Range br && a instanceof Range ar) {
            return minOf(br) == minOf(ar) && Objects.equals(br.max(), ar.max());
        }
        return Values.equal(b, a);
    }

    /**
     * Whether a rule accepts with the parameter {@code after} all it did with {@code before}. False when
     * that cannot be told, as with a parameter that names a sibling property.
     */
    private static boolean acceptsAll(String code, Object before, Object after) {
        if (RuleParameters.sibling(before) != null || RuleParameters.sibling(after) != null) return false;
        if (before instanceof Range b && after instanceof Range a) {
            return minOf(a) <= minOf(b) && (a.max() == null || (b.max() != null && a.max() >= b.max()));
        }
        return switch (code) {
            case "enum" -> before instanceof Collection<?> b && after instanceof Collection<?> a && new HashSet<Object>(a).containsAll(b);
            case "maxLength", "lessThan", "lessThanOrEqual", "before" -> isUpTo(before, after);
            case "minLength", "greaterThan", "greaterThanOrEqual", "after" -> isUpTo(after, before);
            default -> false;
        };
    }

    /** Whether {@code low} is not above {@code high}: two numbers, or two texts. */
    private static boolean isUpTo(Object low, Object high) {
        if (Values.comparable(low) instanceof BigDecimal l && Values.comparable(high) instanceof BigDecimal h) {
            return l.compareTo(h) <= 0;
        }
        return low instanceof String l && high instanceof String h && l.compareTo(h) <= 0;
    }

    private static Map<String, List<Rule>> groupRules(List<Rule> rules) {
        Map<String, List<Rule>> out = new LinkedHashMap<>();
        for (Rule r : rules) {
            out.computeIfAbsent(r.code(), k -> new ArrayList<>()).add(r);
        }
        return out;
    }

    private static boolean containsEquivalentRule(List<Rule> list, Rule target) {
        for (Rule r : list) {
            if (r.code().equals(target.code()) && r.warnOnly() == target.warnOnly()
                    && sameParameter(r.value(), target.value())) {
                return true;
            }
        }
        return false;
    }

    private static BigInteger parseTtlSafe(String ttl) {
        return DrefDuration.isValid(ttl) ? DrefDuration.seconds(ttl) : null;
    }

    private static String blankToNull(String s) {
        return Values.isBlank(s) ? null : Values.trim(s);
    }
}
