package dev.dref;

import dev.dref.annotation.Model;
import dev.dref.annotation.Property;
import dev.regl.ValidationResult;
import dev.regl.rules.Email;
import dev.regl.rules.NotEmpty;
import dev.regl.rules.Positive;
import dev.regl.rules.Range;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

/** Models described by annotated classes. */
public class DrefAnnotationTest {

    private static List<String> errors(ValidationResult result) {
        return result.errors().stream().map(e -> e.field() + " " + e.rule()).toList();
    }

    enum Status { OPEN, PAID }

    @Model
    record Money(@Property(required = true) @Positive double amount, @Property(required = true) String currency) {}

    @Model(name = "Address")
    static class PostalAddress {
        private final String town;
        private final Money rent;

        PostalAddress(String town, Money rent) {
            this.town = town;
            this.rent = rent;
        }

        @Property(name = "city", required = true)
        @NotEmpty
        public String getTown() { return town; }

        @Property
        public Money getRent() { return rent; }
    }

    @Model(authority = ModelAuthority.CLIENT, ttl = "30d")
    record Order(
            @Property(key = true, required = true) String id,
            @Property Status status,
            @Property LocalDate placed,
            @Property @Email String contact,
            @Property(required = true) PostalAddress address,
            @Property @Range(min = 1) List<Money> payments,
            @Property Money[] refunds,
            @Property Set<String> tags
    ) {}

    private static final Money TEN = new Money(10, "SEK");

    @Test
    void aMemberOfAnAnnotatedClassHoldsAnEmbeddedValue() {
        DomainModel order = DrefModel.build(Order.class);
        dev.dref.Property address = order.property("address");
        assertTrue(address.isEmbeddedValue());
        assertEquals("Address", address.embeddedModelName());
        assertEquals(DrefModel.build(PostalAddress.class), address.embeddedModel());
        assertTrue(address.required());
        assertFalse(address.list());
        assertEquals("Money", address.embeddedModel().property("rent").embeddedModelName());
        for (String list : List.of("payments", "refunds")) {
            assertEquals("Money", order.property(list).embeddedModelName());
            assertTrue(order.property(list).list(), list + " is a list, whether the annotation says so or not");
        }
        assertEquals(FieldType.STRING, order.property("status").type());
        assertEquals(FieldType.DATE, order.property("placed").type());
        assertEquals(FieldType.STRING, order.property("tags").type());
        assertTrue(order.property("tags").list());
    }

    @Test
    void aClassWithoutAKeyIsAValue() {
        assertEquals(ModelType.VALUE, DrefModel.build(Money.class).classify());
        assertEquals(ModelType.VALUE, DrefModel.build(PostalAddress.class).classify());
        assertEquals(ModelType.ENTITY, DrefModel.build(Order.class).classify());

        DrefDomain shop = DrefDomain.builder("Shop")
                .model(DrefModel.build(Order.class)).model(DrefModel.build(PostalAddress.class)).model(DrefModel.build(Money.class))
                .build();
        assertEquals(List.of(), errors(shop.validate()));
        shop.removeModel("Money");
        assertEquals(List.of("Order.payments unknownEmbeddedValue", "Order.refunds unknownEmbeddedValue", "Address.rent unknownEmbeddedValue"),
                errors(shop.validate()));
    }

    @Test
    void theValuesInAnObjectAreCheckedAllTheWayDown() {
        Order right = new Order("o-1", Status.OPEN, LocalDate.of(2026, 5, 1), "ada@example.com",
                new PostalAddress("Malmö", TEN), List.of(TEN), new Money[] {TEN}, Set.of("new"));
        assertEquals(List.of(), errors(DrefValidator.validateInstance(right)));

        Order wrong = new Order("o-1", null, null, "ada", new PostalAddress(" ", new Money(-5, "SEK")),
                List.of(), new Money[] {TEN, new Money(3, null)}, null);
        assertEquals(List.of("contact email", "address.city notEmpty", "address.rent.amount positive", "payments range", "refunds[1].currency required"),
                errors(DrefValidator.validateInstance(wrong)));
        assertEquals(List.of("address required"), errors(DrefValidator.validateInstance(
                new Order("o-1", null, null, null, null, null, null, null))));
    }

    @Model(authority = ModelAuthority.CLIENT, ephemeral = true)
    record Cursor(@Property(authority = "internal") int x) {}

    @Model
    record Session(@Property(key = true) String id, @Property(ephemeral = true) Cursor cursor) {}

    @Test
    void whatAValueMayNotSayIsReportedForAClassToo() {
        DomainModel cursor = DrefModel.build(Cursor.class);
        assertTrue(cursor.isEphemeral());
        assertEquals(ModelAuthority.CLIENT, cursor.authority());
        DomainModel session = DrefModel.build(Session.class);
        assertNull(session.ephemeral());
        assertEquals(ModelAuthority.INTERNAL, session.authority());
        assertTrue(session.property("cursor").effectiveEphemeral(session));
        assertEquals(List.of("id"), session.durable().properties().stream().map(dev.dref.Property::name).toList());

        assertEquals(List.of("Cursor embeddedValueAuthority", "Cursor embeddedValueEphemeral", "Cursor.x embeddedValueAuthority"),
                errors(DrefDomain.builder("Drawing").model(session).model(cursor).build().validate()));
    }

    @Model
    static class Author {
        @Property(key = true) public String id;
        @Property public List<Book> books;
        @Property(type = FieldType.STRING) public Book favourite;
    }

    @Model
    static class Book {
        @Property(key = true) public String isbn;
        @Property public Author author;
    }

    @Test
    void classesThatHoldOneAnotherAreBuiltOnceAndReported() {
        DomainModel author = DrefModel.build(Author.class);
        DomainModel book = author.property("books").embeddedModel();
        assertEquals("Book", book.name());
        assertSame(author, book.property("author").embeddedModel());
        assertFalse(author.property("favourite").isEmbeddedValue(), "a type that is given wins");
        assertEquals(List.of(
                "Author.books embeddedValueNotValue", "Author.books embeddedValueCycle",
                "Book.author embeddedValueNotValue", "Book.author embeddedValueCycle"),
                errors(DrefDomain.builder("Library").model(author).model(book).build().validate()));

        Author ada = new Author();
        ada.id = "a-1";
        Book notes = new Book();
        notes.isbn = "n-1";
        ada.books = List.of(notes);
        assertEquals(List.of(), errors(DrefValidator.validateInstance(ada)));
        notes.author = ada; // and back again: the book is found inside itself
        assertEquals(List.of("books[0].author.books[0] type"), errors(DrefValidator.validateInstance(ada)));
    }

    record Plain(String text) {}

    @Model
    record Note(@Property(key = true) String id, @Property Plain body) {}

    @Test
    void aClassThatIsNoModelIsStillReadAsAText() {
        assertEquals(FieldType.STRING, DrefModel.build(Note.class).property("body").type());
        assertEquals(List.of("body type"), errors(DrefValidator.validateInstance(new Note("n-1", new Plain("text")))));
    }
}
