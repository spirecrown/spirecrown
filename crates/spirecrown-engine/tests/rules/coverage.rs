//! Every rule of sections 1 to 9 of `docs/rules.md` has a test here and a case in `fixtures/`,
//! and every rule they cite is one the spec numbers.
//!
//! A test cites the rules whose numbers open the first line of its doc comment, before the first
//! colon (`/// 2.1, 2.2, 2.5: ...`). Plain comments between the doc comment and `#[test]`, which
//! work out the numbers a test expects, are passed over, and an ignored test cites nothing. A
//! case of the fixtures cites the rules of its `rules` list. `"9"` stands for the stats and
//! attacks tables of section 9.

use std::fs;

use crate::fixtures::{files, load};
use crate::helpers::from_crate;

/// The rules no test or fixture cites, each with the reason.
const UNCITED: [(&str, &str); 2] = [
    (
        "1.4",
        "A game has a north side and a south side and no other (`Side` has two values), so it \
         holds by construction.",
    ),
    (
        "1.7",
        "It describes what the spec leaves out, adjacent seating, which no source explains, so \
         the engine has nothing to run.",
    ),
];

/// The number written in these digits, and none for anything else ("+1", "").
fn digits(text: &str) -> Option<u32> {
    if !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit()) {
        text.parse().ok()
    } else {
        None
    }
}

/// The rule a line of the spec opens with: `**`, digits, a dot, digits, then `*` or a space.
fn opening_rule(line: &str) -> Option<(u32, u32)> {
    let (section, rest) = line.strip_prefix("**")?.split_once('.')?;
    let end = rest.find(['*', ' '])?;
    Some((digits(section)?, digits(&rest[..end])?))
}

/// The rules of sections 1 to 9 of `docs/rules.md`, as (section, number), in the file's order.
fn rules() -> Vec<(u32, u32)> {
    let text = fs::read_to_string(from_crate("../../docs/rules.md"))
        .unwrap_or_else(|error| panic!("cannot read docs/rules.md: {error}"));
    rules_in(&text).unwrap_or_else(|line| {
        panic!(
            "docs/rules.md: a line opens with {line}, which is no rule. A rule opens with its \
             number in bold, as **3.8** or **9.1 Scout.**"
        )
    })
}

/// The rules of sections 1 to 9 of a spec, or the opening of a line that starts with `**` and a
/// digit and is no rule, so that a rule written wrong fails instead of dropping out.
fn rules_in(text: &str) -> Result<Vec<(u32, u32)>, String> {
    let mut rules = Vec::new();
    for line in text.lines() {
        let numbered = line
            .strip_prefix("**")
            .is_some_and(|rest| rest.starts_with(|first: char| first.is_ascii_digit()));
        if numbered {
            let rule = opening_rule(line)
                .ok_or_else(|| line.split(' ').next().unwrap_or(line).to_string())?;
            if (1..=9).contains(&rule.0) {
                rules.push(rule);
            }
        }
    }
    Ok(rules)
}

fn written((section, number): (u32, u32)) -> String {
    format!("{section}.{number}")
}

/// The rules as they are cited, "3.8".
fn rule_names() -> Vec<String> {
    rules().into_iter().map(written).collect()
}

/// A citation's place in the order of the rules: "3.18" is (3, 18), and "9" is (9, 0).
fn order(rule: &str) -> (u32, u32) {
    let (section, number) = rule.split_once('.').unwrap_or((rule, "0"));
    (
        digits(section).unwrap_or(u32::MAX),
        digits(number).unwrap_or(u32::MAX),
    )
}

/// Each test file `main.rs` names, as `tests/rules/turn.rs`, and a rule one of its tests cites.
fn test_citations() -> Vec<(String, String)> {
    let read = |file: &str| {
        fs::read_to_string(from_crate(file)).unwrap_or_else(|error| panic!("{file}: {error}"))
    };
    let main = read("tests/rules/main.rs");
    let mut cited = Vec::new();
    for module in main
        .lines()
        .filter_map(|line| line.strip_prefix("mod ")?.strip_suffix(';'))
    {
        let file = format!("tests/rules/{module}.rs");
        cited.extend(cited_in(&file, &read(&file)));
    }
    cited
}

/// The rules the tests of one file cite, as the module's doc describes. Each comma-separated
/// item of a list that opens with a digit is a citation, so an item that is no rule ("3.9 and
/// 3.77") fails `coverage_every_citation_is_a_rule` instead of dropping out.
fn cited_in(file: &str, text: &str) -> Vec<(String, String)> {
    let lines: Vec<&str> = text.lines().map(str::trim).collect();
    let mut cited = Vec::new();
    for index in (0..lines.len()).filter(|&index| lines[index] == "#[test]") {
        let ignored = lines
            .get(index + 1)
            .is_some_and(|below| below.starts_with("#[ignore"));
        let opening = lines[..index]
            .iter()
            .rev()
            .skip_while(|above| above.starts_with("//") && !above.starts_with("///"))
            .take_while(|above| above.starts_with("///"))
            .last()
            .and_then(|first| first.strip_prefix("/// "))
            .and_then(|comment| comment.split_once(':'));
        let listed = opening
            .filter(|(list, _)| !ignored && list.starts_with(|first: char| first.is_ascii_digit()));
        if let Some((list, _)) = listed {
            cited.extend(
                list.split(',')
                    .map(|item| (file.to_string(), item.trim().to_string())),
            );
        }
    }
    cited
}

/// Each case of the fixtures, as `fixtures/turn.json, "its name"`, and a rule it cites.
fn fixture_citations() -> Vec<(String, String)> {
    let mut cited = Vec::new();
    for file in files() {
        for case in load(&format!("{file}.json")) {
            let place = format!("fixtures/{file}.json, \"{}\"", case.name);
            cited.extend(case.rules.into_iter().map(|rule| (place.clone(), rule)));
        }
    }
    cited
}

/// The citations of the tests, then those of the fixtures.
fn all_citations() -> Vec<(String, String)> {
    let mut cited = test_citations();
    cited.extend(fixture_citations());
    cited
}

/// The rules, in order, that no citation names and `UNCITED` does not list.
fn uncited(citations: &[(String, String)]) -> String {
    let mut left: Vec<(u32, u32)> = rules()
        .into_iter()
        .filter(|&rule| {
            let name = written(rule);
            !citations.iter().any(|(_, cited)| *cited == name)
                && !UNCITED.iter().any(|(listed, _)| *listed == name)
        })
        .collect();
    left.sort();
    left.into_iter().map(written).collect::<Vec<_>>().join(", ")
}

/// coverage: docs/rules.md numbers the rules of each of sections 1 to 9 from 1, with no gaps
#[test]
fn coverage_the_rules_of_each_section_are_numbered_from_1_with_no_gaps() {
    let rules = rules();
    for section in 1..=9 {
        let numbers: Vec<u32> = rules
            .iter()
            .filter(|(of, _)| *of == section)
            .map(|&(_, number)| number)
            .collect();
        assert!(
            !numbers.is_empty(),
            "docs/rules.md has no rules in section {section}."
        );
        for (index, (&got, wanted)) in numbers.iter().zip(1..).enumerate() {
            assert!(
                got == wanted,
                "docs/rules.md, section {section}: {} comes {section}.{got}, not {section}.{wanted}.",
                match index {
                    0 => "first".to_string(),
                    _ => format!("after {section}.{}", numbers[index - 1]),
                }
            );
        }
    }
}

/// coverage: every rule of sections 1 to 9 is cited by a test, except those UNCITED lists
#[test]
fn coverage_every_rule_is_cited_by_a_test() {
    let missing = uncited(&test_citations());
    assert!(
        missing.is_empty(),
        "Rules of docs/rules.md cited by no test: {missing}. A test cites the rules whose \
         numbers open its doc comment, as in \"/// 3.8: a unit that has moved cannot move back\"."
    );
}

/// coverage: every rule of sections 1 to 9 is cited by a fixture, except those UNCITED lists
#[test]
fn coverage_every_rule_is_cited_by_a_fixture() {
    let missing = uncited(&fixture_citations());
    assert!(
        missing.is_empty(),
        "Rules of docs/rules.md cited by no fixture: {missing}. A case of fixtures/*.json cites \
         the rules in its \"rules\" list."
    );
}

/// coverage: every rule a test or a fixture cites is a rule of sections 1 to 9, or 9 for its tables
#[test]
fn coverage_every_citation_is_a_rule() {
    let rules = rule_names();
    let mut wrong: Vec<(String, String)> = all_citations()
        .into_iter()
        .filter(|(_, rule)| rule != "9" && !rules.contains(rule))
        .collect();
    wrong.sort_by_key(|(place, rule)| (order(rule), place.clone()));
    wrong.dedup();
    let listed: Vec<String> = wrong
        .iter()
        .map(|(place, rule)| format!("{place} cites {rule}"))
        .collect();
    assert!(
        wrong.is_empty(),
        "These citations name no rule of docs/rules.md, sections 1 to 9: {}.",
        listed.join("; ")
    );
}

/// coverage: each rule UNCITED lists is a rule, and no test or fixture cites it
#[test]
fn coverage_each_rule_uncited_lists_is_a_rule_no_test_or_fixture_cites() {
    let rules = rule_names();
    let citations = all_citations();
    for (rule, _) in UNCITED {
        assert!(
            rules.iter().any(|name| name == rule),
            "UNCITED lists {rule}, which is not a rule of docs/rules.md, sections 1 to 9."
        );
        if let Some((place, _)) = citations.iter().find(|(_, cited)| cited == rule) {
            panic!("UNCITED lists {rule}, which {place} cites: take it off the list.");
        }
    }
}

/// coverage: a line of the spec that opens like a rule and is none fails rather than drops out
#[test]
fn coverage_a_line_that_opens_like_a_rule_and_is_none_fails() {
    let good =
        "## 3. A turn\n\n**3.17** A rule.\n\n**9.16 Furgon.** A unit.\n**10.1 Drops.** Later.";
    assert_eq!(rules_in(good), Ok(vec![(3, 17), (9, 16)]));
    for (line, opening) in [
        ("**3.18.** A new rule.", "**3.18.**"),
        ("**9.17: New unit.** A unit.", "**9.17:"),
        ("**5.4a** A rule.", "**5.4a**"),
    ] {
        assert_eq!(
            rules_in(&format!("{good}\n{line}")),
            Err(opening.to_string())
        );
    }
}

/// coverage: a test cites the first line of its doc comment, every item of a list that opens with a digit, and nothing when ignored
#[test]
fn coverage_a_test_cites_the_first_line_of_its_doc_comment_every_item_and_nothing_when_ignored() {
    let text = [
        "/// 3.9, 9: the first line of the doc comment",
        "/// and its second, 4.1: not a citation",
        "// 3.10: a plain comment, passed over",
        "#[test]",
        "fn cited() {}",
        "/// 3.11: an ignored test",
        "#[test]",
        "#[ignore]",
        "fn ignored() {}",
        "/// 3.12 and 3.77: a list with a word in it",
        "#[test]",
        "fn worded() {}",
        "/// opponent: a title, not a list of rules",
        "#[test]",
        "fn titled() {}",
    ]
    .join("\n");
    let cited: Vec<String> = cited_in("x.rs", &text)
        .into_iter()
        .map(|(_, rule)| rule)
        .collect();
    assert_eq!(cited, ["3.9", "9", "3.12 and 3.77"]);
}
