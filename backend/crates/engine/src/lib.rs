//! Règles du jeu CyberLab : le monde simulé et les événements qui s'y produisent.
//!
//! Le même code vérifie les parties sur le serveur et les fait jouer dans le navigateur (WebAssembly). Il ne
//! lit donc ni l'heure réelle, ni le disque, ni le réseau, ni le hasard : un rejeu redonne la même partie.

pub mod clock;
pub mod commands;
pub mod events;
pub mod vfs;
pub mod world;
