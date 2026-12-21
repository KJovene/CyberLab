//! Services simulés des machines, et de quoi s'y connecter.

mod connection;
pub mod http;
mod tcp;

pub use connection::{ConnectError, Connection};
pub use tcp::TcpService;
