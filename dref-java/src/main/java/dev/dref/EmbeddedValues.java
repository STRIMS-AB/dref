package dev.dref;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * What the embedded values of a domain say together (specification §3.1.1): which models hold themselves, and how many
 * properties each model has when its values are opened out. Every model is looked at once, however many ways lead to it.
 */
final class EmbeddedValues {

    /** No model may have more properties than this with its values opened out. */
    static final int MAX_PROPERTIES = 1000;

    private final Map<String, DomainModel> models;
    /** Models that lead to one another have the same loop number; a model on no loop is alone with its own. */
    private final Map<String, Integer> loop = new HashMap<>();
    private final Map<String, Long> sizes = new HashMap<>();

    /** @param models the models of the domain by name, the first of each name */
    EmbeddedValues(Map<String, DomainModel> models) {
        this.models = models;
        for (String name : models.keySet()) {
            if (!loop.containsKey(name)) walk(name);
        }
    }

    /** Whether the value model {@code held} by a property of {@code holder} leads back to {@code holder}. */
    boolean leadsBack(String holder, String held) {
        return held.equals(holder) || loop.get(held).equals(loop.get(holder));
    }

    /**
     * Whether a model has too many properties when each embedded value counts as those of its model, one or a list. A
     * model that leads into a loop has no such count.
     */
    boolean isTooLarge(DomainModel model) {
        return sizes.getOrDefault(model.name(), 0L) > MAX_PROPERTIES
                && model.properties().stream().anyMatch(this::holdsKnownValue);
    }

    private boolean holdsKnownValue(Property property) {
        return property.isEmbeddedValue() && models.containsKey(property.embeddedModelName());
    }

    /** A model on the way: the values it holds, and how many of them were followed. */
    private static final class Step {
        final String name;
        final List<String> held;
        final int order;
        int followed = 0;
        /** The order of the earliest model on the way that this one leads back to. */
        int earliest;

        Step(String name, List<String> held, int order) {
            this.name = name;
            this.held = held;
            this.order = order;
            this.earliest = order;
        }
    }

    /**
     * Tarjan's strongly connected parts: a part is complete when its first model leads back to none before it, and
     * every value it leads to is complete by then. The way is a list and not a recursion, for a chain of any length.
     */
    private void walk(String first) {
        Map<String, Integer> order = new HashMap<>();
        Deque<String> open = new ArrayDeque<>();
        Deque<Step> way = new ArrayDeque<>();
        way.push(enter(first, order, open));
        while (!way.isEmpty()) {
            Step step = way.peek();
            if (step.followed < step.held.size()) {
                String next = step.held.get(step.followed++);
                if (loop.containsKey(next)) continue;
                if (order.containsKey(next)) step.earliest = Math.min(step.earliest, order.get(next));
                else way.push(enter(next, order, open));
                continue;
            }
            way.pop();
            if (!way.isEmpty()) way.peek().earliest = Math.min(way.peek().earliest, step.earliest);
            if (step.earliest == step.order) complete(step, open);
        }
    }

    private Step enter(String name, Map<String, Integer> order, Deque<String> open) {
        List<String> held = new ArrayList<>();
        for (Property property : models.get(name).properties()) {
            if (holdsKnownValue(property)) held.add(property.embeddedModelName());
        }
        order.put(name, order.size());
        open.push(name);
        return new Step(name, held, order.get(name));
    }

    private void complete(Step step, Deque<String> open) {
        int number = loop.size();
        boolean alone = open.peek().equals(step.name) && !step.held.contains(step.name);
        String name;
        do {
            name = open.pop();
            loop.put(name, number);
        } while (!name.equals(step.name));
        if (alone && sizes.keySet().containsAll(step.held)) {
            long size = models.get(step.name).properties().size() - step.held.size();
            for (String held : step.held) size += sizes.get(held);
            // Enough to know it is too large: the sizes of a long chain grow beyond any number.
            sizes.put(step.name, Math.min(size, MAX_PROPERTIES + 1L));
        }
    }
}
