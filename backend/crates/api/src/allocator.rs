//! Mémoire du serveur. Une ligne lourde, rejouée, réserve et rend des milliers de fois un texte d'un mégaoctet.
//! L'allocateur de glibc le rend au système à chaque fois, puis le redemande : ce va-et-vient prenait les trois quarts des
//! 3 secondes accordées à un rejeu, et une partie que le navigateur avait acceptée ne pouvait plus être enregistrée.
//! mimalloc garde cette mémoire un court moment pour la resservir. `no_thp` : sans pages de 2 Mio, qui doublaient la
//! mémoire du serveur au repos sans rien accélérer.
//!
//! Déclaré dans ce crate et non dans `main.rs` : les tests qui en dépendent ont ainsi le même que le programme. Ceux des
//! autres crates gardent celui du système.

use mimalloc::MiMalloc;

#[global_allocator]
static ALLOCATOR: MiMalloc = MiMalloc;
