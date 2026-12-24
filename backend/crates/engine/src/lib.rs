//! Règles du jeu CyberLab : le monde simulé, le terminal et la partie.
//!
//! Le même code vérifie les parties sur le serveur et les fait jouer dans le navigateur (WebAssembly). Il ne
//! lit donc ni l'heure réelle, ni le disque, ni le réseau, ni le hasard : un rejeu redonne la même partie.

mod calendar;
pub mod clock;
pub mod commands;
pub mod events;
pub mod game;
pub mod limits;
pub mod mission;
mod name_set;
pub mod services;
pub mod shell;
#[cfg(test)]
mod testing;
pub mod text;
pub mod vfs;
pub mod world;
