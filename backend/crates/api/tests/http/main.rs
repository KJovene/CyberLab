//! Routes du serveur, appelées sans réseau sur une copie de `backend/fixtures/legacy.db` : une base créée par
//! l'application Next.js, avec les comptes d'Alice et de Zoé.

#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]

mod app;
mod auth;
mod missions;
mod other_player;
mod protections;
mod runs;
mod saves;
mod shutdown;
mod stalls;
