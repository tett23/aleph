// ADR 0194, stage one: can the tree-sitter runtime and a grammar be built
// for wasm32-unknown-unknown and parse a Markdown text?

#[unsafe(no_mangle)]
pub extern "C" fn probe() -> u32 {
    let mut parser = tree_sitter::Parser::new();
    parser
        .set_language(&tree_sitter_md::LANGUAGE.into())
        .expect("the Markdown grammar loads");
    parser
        .parse("# a\n\nb\n", None)
        .map(|tree| tree.root_node().child_count())
        .unwrap_or(0)
}
