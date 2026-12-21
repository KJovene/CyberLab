//! Services simulés des machines, et de quoi s'y connecter.

pub mod http;
mod tcp;

pub use tcp::{ConnectError, Connection, TcpService};
